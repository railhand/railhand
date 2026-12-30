import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { errorMessage, formatRepoRef, parseRepoRef } from '@railhand/core-api';
import type { Clock, CodeHost, LocatedRepo, ModuleLogger, RepoHints, RepoLocator, RepoRef, RunMode } from '@railhand/core-api';
import { safeGit } from '../platform/safe-git.ts';
import { requireRegularFileInside } from '../platform/regular-file.ts';
import type { CoreConfig } from '../config/core-schema.ts';
import { Clones, cloneKey } from './clones.ts';
import { SearchLimiter } from './rate-limit.ts';

/** The `git` call of the locator. `safeGit` of the platform is the default. */
export type GitCall = (args: string[], cwd: string) => Promise<string>;

/** A related repository with the facts that the reader needs. */
export interface LocatedRepository extends LocatedRepo {
  /** True when the folder is the checkout of the user and must not be read from disk: use `readFile`. */
  readFromRemote: boolean;
}

/** What the locator needs (FR-808). */
export interface LocatorOptions {
  /** The managed clone root (AC-803.7). The related-repository cache is in it. */
  cloneRoot: string;
  mode: RunMode;
  clock: Clock;
  logger?: ModuleLogger;
  hosts: readonly CodeHost[];
  config: Pick<CoreConfig['repositories'], 'roots' | 'pullDefaultBranch' | 'catalog' | 'cacheMaxMb'>;
  git?: GitCall;
  /** For the tests of the cache size. */
  sizeOf?: (dir: string) => Promise<number>;
}

const defaultGit: GitCall = (args, cwd) => safeGit(args, { cwd });

function isSafeFolderName(name: string): boolean {
  return name !== '' && name !== '.' && !name.includes('..') && !name.includes('/') && !name.includes('\\');
}

async function isGitRepo(dir: string): Promise<boolean> {
  return stat(join(dir, '.git')).then(() => true, () => false);
}

/** True when `dir` is `root` or a folder inside it. */
function isInside(root: string, dir: string): boolean {
  const path = relative(root, dir);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function remoteName(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:\\]/).at(-1) ?? '';
}

/**
 * Finds the folder of a related repository (FR-808). In the mode `local` it searches the parent folder of the target
 * repository and the folders of `repositories.roots`, by folder name and by the URL of `origin`. It never changes the checkout of
 * the user, except `git pull --ff-only` on a clean default branch. When the update fails, it reads `origin/<default>`. Else it uses the catalog and the code search of the code hosts
 * and a shallow clone in `.clones/` under the managed clone root. It makes at most 10 search calls per minute for each code host.
 */
export class RepositoryLocator implements RepoLocator {
  readonly #options: LocatorOptions;
  readonly #git: GitCall;
  readonly #clones: Clones;
  readonly #limiters = new Map<string, SearchLimiter>();

  constructor(options: LocatorOptions) {
    this.#options = options;
    this.#git = options.git ?? defaultGit;
    this.#clones = new Clones({
      cloneRoot: options.cloneRoot,
      clock: options.clock,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      ...(options.sizeOf === undefined ? {} : { sizeOf: options.sizeOf }),
    });
  }

  async locate(name: string, hints: RepoHints): Promise<LocatedRepository | undefined> {
    if (this.#options.mode === 'local') {
      const local = await this.#locateLocal(name, hints);
      if (local !== undefined) return local;
    }
    return this.#locateRemote(name, hints);
  }

  /**
   * Reads a file of a located repository. A link or a special file is refused. A checkout of the user that is not on
   * the default branch is read with `git show`.
   */
  async readFile(located: LocatedRepo, path: string): Promise<string> {
    if (located.readFromRemote !== true) {
      // A link or a special file in the repository must not send other files to an agent (D-37).
      const file = join(located.path, path);
      await requireRegularFileInside(located.path, file);
      return readFile(file, 'utf8');
    }
    return this.#git(['show', `origin/${located.defaultBranch ?? 'main'}:${path}`], located.path);
  }

  /** A folder in the managed clone root holds clones of the orchestrator, never a repository of the user, so it is not searched (AC-808.1). */
  #searchDirs(hints: RepoHints): string[] {
    const parent = hints.targetPath === undefined ? [] : [dirname(hints.targetPath)];
    return [...new Set([...parent, ...this.#options.config.roots])].filter((dir) => !isInside(this.#options.cloneRoot, dir));
  }

  async #locateLocal(name: string, hints: RepoHints): Promise<LocatedRepository | undefined> {
    for (const dir of this.#searchDirs(hints)) {
      const folder = await this.#findIn(dir, name);
      if (folder !== undefined) return this.#prepareLocal(name, folder);
    }
    return undefined;
  }

  async #findIn(dir: string, name: string): Promise<string | undefined> {
    if (!isSafeFolderName(name)) return undefined;
    const direct = join(dir, name);
    if (await isGitRepo(direct)) return direct;
    for (const entry of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (!entry.isDirectory() || !(await isGitRepo(path))) continue;
      const url = await this.#git(['remote', 'get-url', 'origin'], path).catch(() => '');
      if (remoteName(url) === name) return path;
    }
    return undefined;
  }

  async #defaultBranch(path: string): Promise<string> {
    const head = await this.#git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], path).catch(() => '');
    if (head.trim() !== '') return head.trim().replace(/^origin\//, '');
    for (const branch of ['main', 'master']) {
      if ((await this.#git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], path).catch(() => '')).trim() !== '') return branch;
    }
    return (await this.#git(['rev-parse', '--abbrev-ref', 'HEAD'], path).catch(() => 'main')).trim();
  }

  async #prepareLocal(name: string, path: string): Promise<LocatedRepository> {
    const defaultBranch = await this.#defaultBranch(path);
    const current = (await this.#git(['rev-parse', '--abbrev-ref', 'HEAD'], path)).trim();
    const clean = (await this.#git(['status', '--porcelain'], path)).trim() === '';
    const base = { name, path, origin: 'local' as const, defaultBranch };
    const pull = current === defaultBranch && clean && this.#options.config.pullDefaultBranch;
    try {
      await this.#git(pull ? ['pull', '--ff-only'] : ['fetch'], path);
    } catch (error) {
      // A local commit on the branch or no network must not hide the repository. The last fetched state is read.
      this.#options.logger?.warn('The related repository could not be updated, so its files are read from the last fetched origin', { repository: name, error: errorMessage(error) });
      return { ...base, readFromRemote: true };
    }
    if (pull) return { ...base, readFromRemote: false };
    this.#options.logger?.warn('The related repository is not on a clean default branch, so its files are read from origin', { repository: name, branch: current, clean });
    return { ...base, readFromRemote: true };
  }

  #limiter(host: CodeHost): SearchLimiter {
    const found = this.#limiters.get(host.hostId) ?? new SearchLimiter(this.#options.clock);
    this.#limiters.set(host.hostId, found);
    return found;
  }

  async #findRef(name: string, hints: RepoHints): Promise<RepoRef | undefined> {
    const catalog = hints.catalogRef ?? this.#options.config.catalog[name];
    const fromCatalog = catalog === undefined ? undefined : parseRepoRef(catalog);
    if (fromCatalog !== undefined) return fromCatalog;
    const hosts = [...this.#options.hosts].sort((a, b) => Number(b.hostId === hints.hostId) - Number(a.hostId === hints.hostId));
    for (const host of hosts) {
      await this.#limiter(host).acquire();
      const hit = (await host.searchCode(name)).find((entry) => entry.repo.name === name);
      if (hit !== undefined) return hit.repo;
    }
    return undefined;
  }

  async #locateRemote(name: string, hints: RepoHints): Promise<LocatedRepository | undefined> {
    const repo = await this.#findRef(name, hints);
    const host = repo === undefined ? undefined : this.#options.hosts.find((entry) => entry.hostId === repo.hostId);
    if (repo === undefined || host === undefined) return undefined;
    const info = await host.repoInfo(repo);
    const gitEnv = await host.gitAuthEnv(repo);
    const path = await this.#clones.use({ name: cloneKey(repo), cloneUrl: info.cloneUrl, defaultBranch: info.defaultBranch, gitEnv });
    await this.#clones.trim(this.#options.config.cacheMaxMb, cloneKey(repo));
    this.#options.logger?.info('Related repository cloned', { repository: formatRepoRef(repo) });
    return { name, path, repo, origin: 'clone', defaultBranch: info.defaultBranch, readFromRemote: false };
  }
}
