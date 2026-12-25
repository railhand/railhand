import { lstat, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock, ModuleLogger, RepoRef } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import { safeSegment, workPaths } from '../work/layout.ts';

const USED_FILE = '.railhand-used';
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
  workDir: string;
  /** The folder of the related-repository cache. Default: `<workDir>/checkouts/.clones`. */
  clonesDir?: string;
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
 * The shallow clones in the managed clone root (AC-808.3, AC-808.4). A clone is made with `--depth 1` and fetched again
 * before each new use. The time of the last use is saved in a small file, so `trim` can delete the least recently used clone first.
 */
export class Clones {
  readonly #options: ClonesOptions;
  readonly #dir: string;
  readonly #mutex = new KeyedMutex();

  constructor(options: ClonesOptions) {
    this.#options = options;
    this.#dir = options.clonesDir ?? workPaths(options.workDir).clonesDir;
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
    if (exists) {
      await safeGit(['fetch', '--depth', '1', 'origin', source.defaultBranch], { cwd: dir, env });
      await safeGit(['reset', '--hard', 'FETCH_HEAD'], { cwd: dir, env: localGitEnv(env) });
    } else {
      await rm(dir, { recursive: true, force: true });
      await mkdir(this.#dir, { recursive: true });
      await safeGit(['clone', '--no-local', '--depth', '1', '--branch', source.defaultBranch, '--', source.cloneUrl, dir], { env });
    }
    await atomicWrite(join(dir, '.git', USED_FILE), this.#options.clock.now().toISOString());
    return dir;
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
