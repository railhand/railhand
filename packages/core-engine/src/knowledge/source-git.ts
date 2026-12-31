import { isOrchError } from '@railhand/core-api';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDir, renameWithRetry } from '../platform/files.ts';
import { requireRegularFileInside } from '../platform/regular-file.ts';
import type { RunGitOptions } from '../platform/git.ts';
import { localGitEnv, safeGit } from '../platform/safe-git.ts';
import { CLONE_CONFIG, stripCredentials } from '../work/checkouts.ts';
import type { InputHistory, KnowledgeGit, RepoRef } from './types.ts';

/** The most characters of `git diff` that go to the agent. */
export const MAX_DIFF_CHARS = 200_000;

/** The most characters of paths in one `git` call. Windows allows about 32,000 characters for a whole command line. */
const MAX_PATH_CHARS = 8000;

/** Splits the paths into groups that each fit into one command line. */
function inParts(paths: readonly string[]): string[][] {
  const parts: string[][] = [];
  let size = 0;
  for (const path of paths) {
    size += path.length + 3;
    const last = parts.at(-1);
    if (last !== undefined && size <= MAX_PATH_CHARS) last.push(path);
    else {
      parts.push([path]);
      size = path.length + 3;
    }
  }
  return parts;
}

/** The lines `<hash> <date> <subject>` of the commits that changed one of the wanted files. Reads `git log --name-only -z` with `%x01` before each commit. */
function logOf(text: string, wanted: ReadonlySet<string>): string {
  const commits = text.split('\x01').slice(1).map((block) => block.split('\0'));
  const touching = commits.filter(([, ...names]) => names.some((name) => wanted.has(name.replace(/^\n/, ''))));
  return touching.map(([line = '']) => `${line}\n`).join('');
}

/** The files of `git diff --name-status --no-renames -z` with the status `A` or `D` that are wanted. */
function namesOf(status: string, wanted: ReadonlySet<string>): { added: string[]; deleted: string[]; changed: string[] } {
  const tokens = status.split('\0');
  const names = { added: [] as string[], deleted: [] as string[], changed: [] as string[] };
  for (let index = 0; index + 1 < tokens.length; index += 2) {
    const kind = tokens[index];
    const path = tokens[index + 1] ?? '';
    if (!wanted.has(path)) continue;
    names.changed.push(path);
    if (kind === 'A') names.added.push(path);
    if (kind === 'D') names.deleted.push(path);
  }
  return names;
}

/**
 * The log, the diff and the added and deleted files of the wanted paths between two commits. There can be thousands of paths,
 * so no call gets all of them: `git` lists all changed names first, and the diff is read only for the wanted ones, in parts.
 */
async function historyOf(dir: string, from: string, to: string, paths: readonly string[]): Promise<InputHistory> {
  const wanted = new Set(paths);
  const log = logOf(await safeGit(['log', '--no-renames', '--name-only', '-z', '--format=%x01%h %ad %s', '--date=short', `${from}..${to}`], { cwd: dir }), wanted);
  const { added, deleted, changed } = namesOf(await safeGit(['diff', '--name-status', '--no-renames', '-z', from, to], { cwd: dir }), wanted);
  let diff = '';
  for (const part of inParts(changed)) {
    if (diff.length > MAX_DIFF_CHARS) break;
    diff += await safeGit(['diff', from, to, '--', ...part], { cwd: dir });
  }
  const clipped = diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n[The diff was cut at ${String(MAX_DIFF_CHARS)} characters]\n` : diff;
  return { log, diff: clipped, added, deleted };
}

/** The paths of the regular files of `git ls-tree -r -z`. Symlinks (mode 120000) and submodules (160000) are left out (D-37). */
function blobPaths(text: string): string[] {
  const paths: string[] = [];
  for (const entry of text.split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const mode = entry.slice(0, entry.indexOf(' '));
    if (mode === '100644' || mode === '100755') paths.push(entry.slice(tab + 1));
  }
  return paths;
}

/** The `env` of the repository and the `signal` of the stop as `safeGit` options. Local calls strip the auth variables (AC-606.7). */
function gitOptions(repo: RepoRef, signal: AbortSignal | undefined, cwd?: string, network = false): RunGitOptions {
  const env = repo.gitEnv === undefined ? undefined : network ? repo.gitEnv : localGitEnv(repo.gitEnv);
  return {
    ...(cwd === undefined ? {} : { cwd }),
    ...(env === undefined ? {} : { env }),
    ...(signal === undefined ? {} : { signal }),
  };
}

/** The URL that `origin` of the clone gets. */
function originOf(repo: RepoRef): string {
  return stripCredentials(repo.remoteUrl ?? repo.sourceUrl);
}

/**
 * True when `dir` is a clone of the repository. A clone of another one (for example after the URL of the code host changed) is cloned
 * again, so its files are never read as files of this repository. The clone is only read, so nothing is lost.
 * `git config` gives the URL as it is saved, without the rewrites of `url.<base>.insteadOf`.
 */
async function isCloneOf(repo: RepoRef, dir: string, signal: AbortSignal | undefined): Promise<boolean> {
  if (!(await isDir(join(dir, '.git')))) return false;
  const origin = await safeGit(['config', '--get', 'remote.origin.url'], gitOptions(repo, signal, dir)).catch(() => '');
  return origin.trim() === originOf(repo);
}

/** Removes the temporary folders that a killed clone into `dir` left. Their names start with the name of `dir`, so other clones are not touched. */
async function removeLeftovers(dir: string): Promise<void> {
  const prefix = `.${basename(dir)}.`;
  for (const name of await readdir(dirname(dir))) {
    if (!name.startsWith(prefix) || !/^[0-9a-f]{8}\.tmp$/.test(name.slice(prefix.length))) continue;
    await rm(join(dirname(dir), name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function clone(repo: RepoRef, dir: string, signal: AbortSignal | undefined): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dirname(dir), { recursive: true });
  await removeLeftovers(dir);
  const temp = join(dirname(dir), `.${basename(dir)}.${randomBytes(4).toString('hex')}.tmp`);
  const git = (args: string[], cwd?: string, network = false): Promise<string> => safeGit(args, gitOptions(repo, signal, cwd, network));
  try {
    await git(['clone', ...CLONE_CONFIG, '--branch', repo.defaultBranch, '--', repo.sourceUrl, temp], undefined, true);
    await git(['remote', 'set-url', 'origin', originOf(repo)], temp);
    await renameWithRetry(temp, dir);
  } catch (error) {
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw error;
  }
}

/** Puts the working tree of the clone on `origin/<default>` and gives its commit. */
async function resetToOrigin(repo: RepoRef, dir: string, signal: AbortSignal | undefined): Promise<string> {
  const local = gitOptions(repo, signal, dir);
  await safeGit(['checkout', '-f', '-B', repo.defaultBranch, `origin/${repo.defaultBranch}`], local);
  await safeGit(['reset', '--hard', `origin/${repo.defaultBranch}`], local);
  // The second `f` also removes a new folder that is a git repository of its own.
  await safeGit(['clean', '-ffd'], local);
  return (await safeGit(['rev-parse', `origin/${repo.defaultBranch}`], local)).trim();
}

/** A failed `git` call that names a lock file of the clone, such as `.git/index.lock`. The path is in the message in each language of git. */
function isLockError(error: unknown): boolean {
  return isOrchError(error) && /\.git[\\/][^'\n]*\.lock\b/.test(error.message);
}

/**
 * Runs `update` on an existing clone. A kill during a `git` call leaves its lock file, and then each later call fails. The clone is
 * only a cache, so it is made again.
 */
async function updateOrClone(repo: RepoRef, dir: string, signal: AbortSignal | undefined, update: () => Promise<string>): Promise<string> {
  try {
    return await update();
  } catch (error) {
    if (!isLockError(error)) throw error;
  }
  await clone(repo, dir, signal);
  return resetToOrigin(repo, dir, signal);
}

/**
 * The real `git` calls of the knowledge step. The clone `source/` is a full clone of the default branch,
 * made at the first use from `sourceUrl` with `origin` set to the real remote, and updated before each step
 * with `git fetch` and a hard reset to `origin/<default>` (AC-501.3). The user's own checkout is never touched.
 */
export function createSourceGit(): KnowledgeGit {
  return {
    async sync(repo, dir, signal) {
      if (await isCloneOf(repo, dir, signal)) {
        return updateOrClone(repo, dir, signal, async () => {
          await safeGit(['fetch', '--prune', 'origin'], gitOptions(repo, signal, dir, true));
          return resetToOrigin(repo, dir, signal);
        });
      }
      await clone(repo, dir, signal);
      return resetToOrigin(repo, dir, signal);
    },
    async reset(repo, dir) {
      await updateOrClone(repo, dir, undefined, () => resetToOrigin(repo, dir, undefined));
    },
    async listFiles(dir, branch) {
      return blobPaths(await safeGit(['ls-tree', '-r', '-z', `origin/${branch}`], { cwd: dir }));
    },
    async readFile(dir, path) {
      const file = join(dir, path);
      await requireRegularFileInside(dir, file);
      return readFile(file);
    },
    async history(dir, from, to, paths): Promise<InputHistory> {
      if (paths.length === 0 || from === to) return { log: '', diff: '', added: [], deleted: [] };
      // A name that starts with `-` would be read as an option by `git log` or `git diff`.
      if (from.startsWith('-') || to.startsWith('-')) return { log: 'The history between the two commits is not available in the clone.', diff: '', added: [], deleted: [] };
      try {
        return await historyOf(dir, from, to, paths);
      } catch {
        return { log: 'The history between the two commits is not available in the clone.', diff: '', added: [], deleted: [] };
      }
    },
  };
}
