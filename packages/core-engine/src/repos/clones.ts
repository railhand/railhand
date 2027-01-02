import { lstat, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isOrchError } from '@railhand/core-api';
import type { Clock, ModuleLogger, RepoRef } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';
import { CLONE_CONFIG } from '../work/checkouts.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import { clonesDirOf, safeSegment } from '../work/layout.ts';

const USED_FILE = '.railhand-used';
/**
 * The settings of a clone that is only context (AC-808.15). A link of the repository becomes a plain text file, so it cannot
 * lead an agent to a file outside the clone. The push URL names no repository, so a push from the clone fails.
 */
const CONTEXT_CONFIG: readonly string[] = [...CLONE_CONFIG, '--config', 'core.symlinks=false', '--config', 'remote.origin.pushurl=railhand-push-is-disabled'];
const MB = 1024 * 1024;

/** What a clone needs: where it comes from and which branch to read. */
export interface CloneSource {
  /** The folder name in `.clones/`, from `cloneKey`. */
  name: string;
  cloneUrl: string;
  defaultBranch: string;
  /** Variables for `git`, for example from `CodeHost.gitAuthEnv`. */
  gitEnv?: Record<string, string>;
}

/** Parts of the clone cache that a test can replace. */
export interface ClonesOptions {
  /** The managed clone root (AC-803.7). It has no default, so a caller cannot put clones in another folder by mistake. */
  cloneRoot: string;
  clock: Clock;
  logger?: ModuleLogger;
  /** The size of a folder in MB. Default: the sum of its file sizes. */
  sizeOf?: (dir: string) => Promise<number>;
}

function plainSegment(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[^A-Za-z0-9]/, '_');
}

/**
 * The folder name of a clone: host, owner and name (`public--team-a--lib`). The name alone is not unique,
 * because `team-a/lib` and `team-b/lib` are two repositories.
 */
export function cloneKey(repo: RepoRef): string {
  return [repo.hostId, repo.owner, repo.name].map(plainSegment).join('--');
}

async function folderSizeMb(dir: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) bytes += (await folderSizeMb(path)) * MB;
    else bytes += (await lstat(path).catch(() => ({ size: 0 }))).size;
  }
  return bytes / MB;
}

/**
 * The shallow clones in the managed clone root (AC-808.3, AC-808.4, AC-808.15). A clone is made with `--depth 1` and fetched,
 * reset and cleaned before each new use, so a change that an agent made does not stay. The time of the last use is saved in a
 * small file, so `trim` can delete the least recently used clone first.
 */
export class Clones {
  readonly #options: ClonesOptions;
  readonly #dir: string;
  readonly #mutex = new KeyedMutex();

  constructor(options: ClonesOptions) {
    this.#options = options;
    this.#dir = clonesDirOf(options.cloneRoot);
  }

  /** The folder of a clone. */
  pathOf(name: string): string {
    return join(this.#dir, safeSegment(name));
  }

  /** Makes the clone or fetches it again, and marks it as used now. Returns its folder. Two uses of one clone run one after the other. */
  use(source: CloneSource): Promise<string> {
    return this.#mutex.run(source.name, () => this.#use(source));
  }

  async #use(source: CloneSource): Promise<string> {
    const dir = this.pathOf(source.name);
    const env = source.gitEnv ?? {};
    const exists = await stat(join(dir, '.git')).then(() => true, () => false);
    if (!exists || !(await this.#refresh(dir, source, env))) await this.#clone(dir, source, env);
    await atomicWrite(join(dir, '.git', USED_FILE), this.#options.clock.now().toISOString());
    return dir;
  }

  /**
   * Fetches the clone again. False when it is broken, for example by a lock file of a process that was stopped. The cache
   * belongs to the orchestrator, so such a clone is made again. A `transient` error, such as no network, keeps the clone.
   */
  async #refresh(dir: string, source: CloneSource, env: Record<string, string>): Promise<boolean> {
    try {
      await safeGit(['fetch', '--depth', '1', 'origin', source.defaultBranch], { cwd: dir, env });
      await safeGit(['reset', '--hard', 'FETCH_HEAD'], { cwd: dir, env: localGitEnv(env) });
      await safeGit(['clean', '-ffdx'], { cwd: dir, env: localGitEnv(env) });
      return true;
    } catch (error) {
      if (!isOrchError(error) || error.kind !== 'permanent') throw error;
      this.#options.logger?.warn('The clone cannot be updated, so it is cloned again', { clone: source.name, error: error.message });
      return false;
    }
  }

  async #clone(dir: string, source: CloneSource, env: Record<string, string>): Promise<void> {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await mkdir(this.#dir, { recursive: true });
    await safeGit(['clone', ...CONTEXT_CONFIG, '--no-local', '--depth', '1', '--branch', source.defaultBranch, '--', source.cloneUrl, dir], { env });
  }

  async #usedAt(dir: string): Promise<number> {
    const text = await readFile(join(dir, '.git', USED_FILE), 'utf8').catch(() => '');
    const time = Date.parse(text);
    return Number.isNaN(time) ? 0 : time;
  }

  /** Deletes the least recently used clones until the folder is not larger than `maxMb` (AC-808.4). Returns the deleted names. */
  async trim(maxMb: number, keep?: string): Promise<string[]> {
    const sizeOf = this.#options.sizeOf ?? folderSizeMb;
    const names = (await readdir(this.#dir).catch(() => [] as string[])).filter((name) => name !== keep);
    const entries: { name: string; size: number; used: number }[] = [];
    for (const name of names) entries.push({ name, size: await sizeOf(join(this.#dir, name)), used: await this.#usedAt(join(this.#dir, name)) });
    const keptSize = keep === undefined ? 0 : await sizeOf(join(this.#dir, keep));
    let total = keptSize + entries.reduce((sum, entry) => sum + entry.size, 0);
    const deleted: string[] = [];
    for (const entry of entries.sort((a, b) => a.used - b.used || a.name.localeCompare(b.name))) {
      if (total <= maxMb) break;
      await rm(join(this.#dir, entry.name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      total -= entry.size;
      deleted.push(entry.name);
      this.#options.logger?.info('Clone deleted to keep the cache small', { clone: entry.name, sizeMb: entry.size, maxMb });
    }
    return deleted;
  }
}
