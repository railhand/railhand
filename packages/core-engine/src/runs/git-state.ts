import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/**
 * A guard for the git settings of a checkout that an agent can write (D-29, D-37).
 * Hooks, `.git/config`, `.git/info`, `.git/modules` and `.git/worktrees` can make a later `git` call run a program.
 * The state of a rebase (`rebase-merge`, `rebase-apply`, `sequencer`) can do it too: an `exec` line in the todo list runs when the rebase goes on.
 * The state is taken before a run and compared after it. A change is restored from the saved copy.
 */

/** The parts of the git folder that the guard watches. */
const WATCHED = ['config', 'hooks', 'info', 'modules', 'worktrees', 'rebase-merge', 'rebase-apply', 'sequencer'];

/** A file that is not bigger is saved in memory, so it can be restored. Hooks and config files are small. */
const MAX_SAVED_BYTES = 256 * 1024;

/** A file that is not bigger is hashed. A bigger one is compared by its size (object and pack files do not change). */
const MAX_HASHED_BYTES = 4 * 1024 * 1024;

interface Entry {
  /** The mode, and the hash of the content or the target of a link. */
  signature: string;
  kind: 'file' | 'link';
  mode: number;
  content?: Buffer;
  target?: string;
}

/** The state of the watched parts of one git folder. */
export interface GitState {
  gitDir: string;
  entries: Map<string, Entry>;
}

async function gitDirOf(checkout: string): Promise<string | undefined> {
  const dot = join(checkout, '.git');
  const info = await lstat(dot).catch(() => undefined);
  if (info === undefined) return undefined;
  if (info.isDirectory()) return dot;
  if (!info.isFile()) return undefined;
  const text = await readFile(dot, 'utf8').catch(() => '');
  const match = /^gitdir:\s*(.+)$/m.exec(text);
  return match?.[1] === undefined ? undefined : resolve(checkout, match[1].trim());
}

async function entryOf(path: string): Promise<Entry | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return undefined;
  const mode = info.mode & 0o777;
  if (info.isSymbolicLink()) {
    const target = await readlink(path);
    return { signature: `link:${target}`, kind: 'link', mode, target };
  }
  if (!info.isFile()) return undefined;
  if (info.size > MAX_HASHED_BYTES) return { signature: `big:${String(mode)}:${String(info.size)}`, kind: 'file', mode };
  const content = await readFile(path);
  const signature = `${String(mode)}:${createHash('sha256').update(content).digest('hex')}`;
  return { signature, kind: 'file', mode, ...(content.length <= MAX_SAVED_BYTES ? { content } : {}) };
}

async function walk(root: string, relative: string, found: Map<string, Entry>): Promise<void> {
  const path = join(root, relative);
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return;
  if (info.isDirectory()) {
    for (const name of await readdir(path)) await walk(root, `${relative}/${name}`, found);
    return;
  }
  const entry = await entryOf(path);
  if (entry !== undefined) found.set(relative, entry);
}

async function readEntries(gitDir: string): Promise<Map<string, Entry>> {
  const found = new Map<string, Entry>();
  for (const name of WATCHED) await walk(gitDir, name, found);
  return found;
}

/** Takes the state of the watched git files of a checkout. Gives `undefined` for a folder that is not a git checkout. */
export async function snapshotGitState(checkout: string): Promise<GitState | undefined> {
  const gitDir = await gitDirOf(checkout);
  return gitDir === undefined ? undefined : { gitDir, entries: await readEntries(gitDir) };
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

/**
 * Compares the watched git files with the saved state and restores them. Gives one text for each change.
 * A file that was too big to save and changed cannot be restored, and the text says so.
 */
export async function checkGitState(state: GitState): Promise<string[]> {
  const now = await readEntries(state.gitDir);
  const problems: string[] = [];
  for (const [path, entry] of now) {
    const before = state.entries.get(path);
    if (before?.signature === entry.signature) continue;
    if (before === undefined) {
      await rm(join(state.gitDir, path), { recursive: true, force: true });
      problems.push(`.git/${path} was added and removed`);
    } else problems.push(`.git/${path} was changed${(await restore(state.gitDir, path, before)) ? ' and restored' : ' and could not be restored'}`);
  }
  for (const [path, before] of state.entries) {
    if (now.has(path)) continue;
    problems.push(`.git/${path} was deleted${(await restore(state.gitDir, path, before)) ? ' and restored' : ' and could not be restored'}`);
  }
  return problems.sort();
}
