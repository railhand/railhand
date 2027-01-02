import { createHash, randomBytes } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { errorMessage, OrchError } from '@railhand/core-api';
import type { ModuleLogger } from '@railhand/core-api';
import { isDir } from '../platform/files.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import { checkGitState, snapshotGitState } from './git-state.ts';
import type { GitState } from './git-state.ts';
import { readStateFile, writeStateFile } from './git-state-file.ts';

/**
 * The guard of the git settings around code that an agent wrote: agent runs, gate commands, `commands.install` and the profile
 * check (FR-606, D-141). The state before the code runs is on disk until the check after it ends. A record that a killed process
 * left is applied first, so a changed setting is never the new base.
 */

/** A file name starts with the hash of the checkout, so the records of one checkout are found without reading the others. */
const RECORD = /^[0-9a-f]{16}-[0-9a-f]{12}\.json$/;

const keyOf = (folder: string): string => createHash('sha256').update(folder).digest('hex').slice(0, 16);

/** An open check of one checkout. */
export interface GitCheck {
  /** Puts the saved settings back and gives one text for each change, like `checkGitState`. */
  check(): Promise<string[]>;
}

export class GitGuard {
  readonly #dir: string;
  readonly #logger: Pick<ModuleLogger, 'warn'> | undefined;
  /** The records of the checks that are open in this process. Every other record is from a process that ended. */
  readonly #open = new Set<string>();
  readonly #mutex = new KeyedMutex();

  /** `dir` is the folder of the records, outside every checkout. */
  constructor(dir: string, logger?: Pick<ModuleLogger, 'warn'>) {
    this.#dir = dir;
    this.#logger = logger;
  }

  /** Saves the state of a checkout before code runs in it. Gives `undefined` for a folder that is not a git checkout. */
  async open(checkout: string): Promise<GitCheck | undefined> {
    // The record must name the folder for a later process, which can start in another working directory.
    const folder = resolve(checkout);
    const key = keyOf(folder);
    await this.#mutex.run(key, async () => {
      for (const file of await this.#leftRecords(`${key}-`)) await this.#apply(file);
    });
    const state = await snapshotGitState(folder);
    if (state === undefined) return undefined;
    const file = join(this.#dir, `${key}-${randomBytes(6).toString('hex')}.json`);
    this.#open.add(file);
    await writeStateFile(file, folder, state);
    return { check: () => this.#close(file, state) };
  }

  /** Runs `work` between a save and a check of the checkout. A change of the git settings is put back and logged. */
  async around<T>(checkout: string, work: () => Promise<T>): Promise<T> {
    const open = await this.open(checkout);
    try {
      return await work();
    } finally {
      if (open !== undefined) this.#report(checkout, await open.check());
    }
  }

  /**
   * Applies the records that an ended process left. Call it once at the start, while no other process works in the work folder.
   * A record that cannot be applied stays and is logged. The next run in that checkout fails with the same message.
   */
  async recover(): Promise<void> {
    for (const file of await this.#leftRecords('')) {
      await this.#apply(file).catch((error: unknown) => {
        this.#logger?.warn('The git settings of a checkout cannot be put back', { error: errorMessage(error) });
      });
    }
  }

  async #close(file: string, state: GitState): Promise<string[]> {
    try {
      const changes = await checkGitState(state);
      await rm(file, { force: true });
      return changes;
    } finally {
      // After a failed check the record stays on disk, and it counts as left over from now on.
      this.#open.delete(file);
    }
  }

  async #leftRecords(prefix: string): Promise<string[]> {
    const names = await readdir(this.#dir).catch(() => []);
    return names
      .filter((name) => name.startsWith(prefix) && RECORD.test(name))
      .map((name) => join(this.#dir, name))
      .filter((file) => !this.#open.has(file));
  }

  /** Puts the settings of one record back and removes the record. The record of a removed checkout is only removed. */
  async #apply(file: string): Promise<void> {
    const { checkout, state } = await readStateFile(file);
    if (await isDir(checkout)) {
      try {
        this.#report(checkout, await checkGitState(state));
      } catch (error) {
        const advice = `The saved git state is in ${file}. Fix or remove the folder ${checkout}, then delete that file and resume.`;
        throw new OrchError('permanent', `${errorMessage(error)}. ${advice}`, { system: 'guard', cause: error });
      }
    }
    await rm(file, { force: true });
  }

  #report(checkout: string, changes: string[]): void {
    if (changes.length > 0) this.#logger?.warn('The git settings of the checkout were changed and are put back', { checkout, changes });
  }
}
