import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { chmod, lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { errorCode, errorMessage, OrchError } from '@railhand/core-api';
import { clearNewMarks, readMarkedFiles } from './index-marks.ts';
import { readRemoteRefs, restoreRemoteRefs } from './remote-refs.ts';
import type { RemoteRefs } from './remote-refs.ts';

/**
 * A guard for the git settings of a checkout that an agent can write (D-29, D-37).
 * Hooks, `.git/config`, `.git/info`, `.git/modules` and `.git/worktrees` can make a later `git` call run a program.
 * `.git/commondir` and `.git/config.worktree` give git other settings.
 * The state of a rebase (`rebase-merge`, `rebase-apply`, `sequencer`) can do it too: an `exec` line in the todo list runs when the rebase goes on.
 * The state is taken before a run and compared after it. A change is restored from the saved copy.
 * The remote refs and the marks of the index that hide a change are saved and restored too.
 * The guard fails closed: a state that it cannot read or restore gives a `permanent` error.
 */

/** The parts of the git folder that the guard watches. */
// A file `.git/origin/<branch>` would take the place of the remote ref `origin/<branch>`.
const WATCHED = ['config', 'config.worktree', 'commondir', 'hooks', 'info', 'modules', 'worktrees', 'rebase-merge', 'rebase-apply', 'sequencer', 'origin'];

/** True for a path below the watched parts of a git folder. A saved state must not name any other file. */
export function isWatchedPath(path: string): boolean {
  const names = path.split(/[\\/]/);
  return WATCHED.includes(names[0] ?? '') && !names.some((name) => name === '' || name === '.' || name === '..');
}

/** Under `modules/` and `worktrees/` only these files can make git run a program. The index changes in normal work. */
const NESTED_SETTING = /\/(?:config|config\.worktree|commondir)$|\/(?:hooks|info)\//;

/** The refs, logs and objects below a git folder of `modules/` or `worktrees/`, which also change in normal work. */
const NESTED_DATA = /^[^/]+\/.+\/(?:refs|logs|objects)\//;

/** These files are put back first, because git reads them before all other settings. */
const RESTORE_FIRST = ['config', 'commondir', 'config.worktree'];

/** A file that is not bigger is saved in memory, so it can be restored. Hooks and config files are small. */
const MAX_SAVED_BYTES = 256 * 1024;

/** A file that is not bigger is hashed. A bigger one is compared by its size (object and pack files do not change). */
const MAX_HASHED_BYTES = 4 * 1024 * 1024;

export interface Entry {
  /** The mode, and the hash of the content or the target of a link. */
  signature: string;
  kind: 'file' | 'link';
  mode: number;
  content?: Buffer;
  target?: string;
}

/** The watched files of a git folder, and the paths that could not be read. */
interface Scan {
  entries: Map<string, Entry>;
  unreadable: string[];
}

/** A file that differs from the saved state. `before` is missing for a new file. */
interface Change {
  path: string;
  before: Entry | undefined;
  exists: boolean;
}

/** The state of the watched parts of one git folder. */
export interface GitState {
  gitDir: string;
  entries: Map<string, Entry>;
  /** The files that are marked to hide their changes. */
  marked: ReadonlySet<string>;
  refs: RemoteRefs;
}

/** The error for a checkout that must not be used. `changes` has one text for each problem. */
function unsafe(message: string, changes: string[] = []): OrchError {
  return new OrchError('permanent', [message, ...changes].join('. '), { system: 'guard', details: { changes } });
}

/** The `.git` folder of a checkout, or `undefined` without `.git`. A link or a file in its place stops the run. */
async function gitDirOf(checkout: string): Promise<string | undefined> {
  const dot = join(checkout, '.git');
  const info = await lstat(dot).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw unsafe(`The git folder cannot be read: ${errorMessage(error)}`);
  });
  if (info === undefined) return undefined;
  if (info.isDirectory()) return dot;
  throw unsafe(`.git is not a folder, so no agent can work in ${checkout}`);
}

async function entryOf(path: string, info: Stats): Promise<Entry> {
  const mode = info.mode & 0o777;
  if (info.isSymbolicLink()) {
    const target = await readlink(path);
    return { signature: `link:${target}`, kind: 'link', mode, target };
  }
  // A pipe or a socket is never opened, because a read could hang.
  if (!info.isFile()) return { signature: 'special', kind: 'file', mode };
  if (info.size > MAX_HASHED_BYTES) return { signature: `big:${String(mode)}:${String(info.size)}`, kind: 'file', mode };
  const content = await readFile(path);
  const signature = `${String(mode)}:${createHash('sha256').update(content).digest('hex')}`;
  return { signature, kind: 'file', mode, ...(content.length <= MAX_SAVED_BYTES ? { content } : {}) };
}

/** False for a file below `modules/` or `worktrees/` that is not a setting of its git folder. */
function isSetting(relative: string): boolean {
  if (!relative.startsWith('modules/') && !relative.startsWith('worktrees/')) return true;
  return NESTED_SETTING.test(relative) && !NESTED_DATA.test(relative);
}

/** Reads one watched path and everything below it. It never follows a link, and a link is always watched. */
async function walk(root: string, relative: string, scan: Scan): Promise<void> {
  const path = join(root, relative);
  try {
    const info = await lstat(path);
    if (info.isDirectory()) {
      for (const name of await readdir(path)) await walk(root, `${relative}/${name}`, scan);
    } else if (info.isSymbolicLink() || isSetting(relative)) scan.entries.set(relative, await entryOf(path, info));
  } catch (error) {
    // A missing file is found by the compare. Any other error means that the state is not known.
    if (errorCode(error) !== 'ENOENT') scan.unreadable.push(relative);
  }
}

async function readEntries(gitDir: string): Promise<Scan> {
  const scan: Scan = { entries: new Map(), unreadable: [] };
  for (const name of WATCHED) await walk(gitDir, name, scan);
  return scan;
}

/** Takes the state of the watched git files of a checkout. Gives `undefined` for a folder that is not a git checkout. */
export async function snapshotGitState(checkout: string): Promise<GitState | undefined> {
  const gitDir = await gitDirOf(checkout);
  if (gitDir === undefined) return undefined;
  const { entries, unreadable } = await readEntries(gitDir);
  if (unreadable.length > 0) throw unsafe(`The git settings of ${checkout} cannot be read: ${unreadable.join(', ')}`);
  const marked = await readMarkedFiles(checkout);
  return { gitDir, entries, marked, refs: await readRemoteRefs(checkout) };
}

async function restore(gitDir: string, path: string, saved: Entry): Promise<boolean> {
  const full = join(gitDir, path);
  await rm(full, { recursive: true, force: true });
  await mkdir(dirname(full), { recursive: true });
  if (saved.kind === 'link' && saved.target !== undefined) {
    await symlink(saved.target, full);
    return true;
  }
  if (saved.content === undefined) return false;
  await writeFile(full, saved.content);
  await chmod(full, saved.mode);
  return true;
}

/** The order of the restore: the main settings files, then new files (also links), then changed and deleted files. */
function rankOf(change: Change): number {
  const first = RESTORE_FIRST.indexOf(change.path);
  if (first >= 0) return first;
  return change.before === undefined ? RESTORE_FIRST.length : RESTORE_FIRST.length + 1;
}

/** The files that differ. A file below a folder that cannot be read is left out, the folder is reported instead. */
function changesOf(before: Map<string, Entry>, now: Scan): Change[] {
  const paths = [...new Set([...before.keys(), ...now.entries.keys()])];
  return paths
    .filter((path) => before.get(path)?.signature !== now.entries.get(path)?.signature)
    .filter((path) => !now.unreadable.some((folder) => path.startsWith(`${folder}/`)))
    .map((path) => ({ path, before: before.get(path), exists: now.entries.has(path) }))
    .sort((a, b) => rankOf(a) - rankOf(b));
}

/** Removes a new file or puts a saved one back. `done` is false when that was not possible. */
async function undo(gitDir: string, { path, before, exists }: Change): Promise<{ text: string; done: boolean }> {
  const what = before === undefined ? 'added' : exists ? 'changed' : 'deleted';
  try {
    if (before === undefined) {
      await rm(join(gitDir, path), { recursive: true, force: true });
      return { text: `.git/${path} was added and removed`, done: true };
    }
    const done = await restore(gitDir, path, before);
    return { text: `.git/${path} was ${what}${done ? ' and restored' : ' and could not be restored'}`, done };
  } catch (error) {
    return { text: `.git/${path} was ${what} and could not be ${before === undefined ? 'removed' : 'restored'}: ${errorMessage(error)}`, done: false };
  }
}

/** Restores the remote refs and the index marks. It runs `git`, so the git settings must be restored before. */
async function restoreRecords(state: GitState, problems: string[]): Promise<string[]> {
  const checkout = dirname(state.gitDir);
  try {
    const refs = await restoreRemoteRefs(checkout, state.refs);
    return [...refs, ...(await clearNewMarks(checkout, state.marked))];
  } catch (error) {
    throw unsafe(`The refs or the index of ${checkout} cannot be restored: ${errorMessage(error)}`, problems);
  }
}

/**
 * Compares the watched git files with the saved state and restores them, then the remote refs and the index marks.
 * Gives one text for each change. It throws a `permanent` error when `.git` is not a folder anymore, a file cannot be
 * read, or a change cannot be undone (a file that was too big to save). `details.changes` of the error has the texts.
 */
export async function checkGitState(state: GitState): Promise<string[]> {
  const info = await lstat(state.gitDir).catch(() => undefined);
  if (info?.isDirectory() !== true) throw unsafe('.git is not a folder anymore, so the git settings cannot be checked');
  const now = await readEntries(state.gitDir);
  const problems = now.unreadable.map((path) => `.git/${path} cannot be read`);
  let safe = problems.length === 0;
  const stuck: string[] = [];
  for (const change of changesOf(state.entries, now)) {
    // A new link that could not be removed would lead a restore below it to the target of the link.
    if (stuck.some((path) => change.path.startsWith(`${path}/`))) continue;
    const undone = await undo(state.gitDir, change);
    problems.push(undone.text);
    safe &&= undone.done;
    if (!undone.done && change.before === undefined) stuck.push(change.path);
  }
  problems.sort();
  if (!safe) throw unsafe(`The git settings of the checkout are not safe, do not use it again: ${dirname(state.gitDir)}`, problems);
  return [...problems, ...(await restoreRecords(state, problems))];
}
