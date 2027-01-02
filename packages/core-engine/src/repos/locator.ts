import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errorMessage, formatRepoRef, parseRepoRef } from '@railhand/core-api';
import type { Clock, CodeHost, LocatedRepo, ModuleLogger, RepoHints, RepoLocator, RepoRef, RunMode } from '@railhand/core-api';
import { safeGit } from '../platform/safe-git.ts';
import { requireRegularFileInside } from '../platform/regular-file.ts';
import type { CoreConfig } from '../config/core-schema.ts';
import { Clones, cloneKey } from './clones.ts';
import { findByOrigin, isGitRepo, isInside } from './folders.ts';
import type { GitCall } from './folders.ts';
import { SearchLimiter } from './rate-limit.ts';

export type { GitCall } from './folders.ts';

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

/**
 * Finds the folder of a related repository (FR-808). In the mode `local` it searches the folders of `repositories.roots`,
 * by folder name and by the URL of `origin`. A checkout of the user that is not on the default branch is used as it is, because
 * the user can have chosen that state, for example for a library with local changes. On the default branch it runs
 * `git pull --ff-only` when the tree is clean, else it reads `origin/<default>`. When no local folder has the repository, it uses
 * the catalog and the code search of the code hosts and a shallow clone in `.clones/` under the managed clone root. It makes at
 * most 10 search calls per minute for each code host.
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
      const local = await this.#locateLocal(name);
      if (local !== undefined) return local;
    }
    return this.#locateRemote(name, hints);
  }

  /**
   * Reads a file of a located repository. A link or a special file is refused. With `readFromRemote` the file is read with
   * `git show`.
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
  #searchDirs(): string[] {
    return [...new Set(this.#options.config.roots)].filter((dir) => !isInside(this.#options.cloneRoot, dir));
  }

  async #locateLocal(name: string): Promise<LocatedRepository | undefined> {
    for (const dir of this.#searchDirs()) {
      const folder = await this.#findIn(dir, name);
      if (folder !== undefined) return this.#prepareLocal(name, folder);
    }
    return undefined;
  }

  async #findIn(dir: string, name: string): Promise<string | undefined> {
    if (!isSafeFolderName(name)) return undefined;
    const direct = join(dir, name);
    if (await isGitRepo(direct)) return direct;
    const entries = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory());
    const repositories: string[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (await isGitRepo(join(dir, entry.name))) repositories.push(join(dir, entry.name));
    }
    return findByOrigin(repositories, name, this.#git);
  }

  /** The default branch of the remote, or `undefined` when the repository does not tell it. */
  async #defaultBranch(path: string): Promise<string | undefined> {
    const head = await this.#git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], path).catch(() => '');
    if (head.trim() !== '') return head.trim().replace(/^origin\//, '');
    for (const branch of ['main', 'master']) {
      if ((await this.#git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], path).catch(() => '')).trim() !== '') return branch;
    }
    return undefined;
  }

  async #prepareLocal(name: string, path: string): Promise<LocatedRepository> {
    const defaultBranch = await this.#defaultBranch(path);
    const current = (await this.#git(['rev-parse', '--abbrev-ref', 'HEAD'], path)).trim();
    if (current !== defaultBranch) {
      // Another branch can be on purpose, so nothing is fetched or changed and the working tree is read (AC-808.2).
      this.#options.logger?.info('The related repository is not on the default branch, so it is read as it is', { repository: name, branch: current });
      return { name, path, origin: 'local', ...(defaultBranch === undefined ? {} : { defaultBranch }), readFromRemote: false };
    }
    const clean = (await this.#git(['status', '--porcelain'], path)).trim() === '';
    const base = { name, path, origin: 'local' as const, defaultBranch };
    const pull = clean && this.#options.config.pullDefaultBranch;
    try {
      await this.#git(pull ? ['pull', '--ff-only'] : ['fetch'], path);
    } catch (error) {
      // A local commit on the branch or no network must not hide the repository. The last fetched state is read.
      this.#options.logger?.warn('The related repository could not be updated, so its files are read from the last fetched origin', { repository: name, error: errorMessage(error) });
      return { ...base, readFromRemote: true };
    }
    if (pull) return { ...base, readFromRemote: false };
    this.#options.logger?.warn('The default branch of the related repository is not updated, so its files are read from origin', { repository: name, branch: current, clean });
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
