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

function lines(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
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
  await safeGit(['clean', '-fd'], local);
  return (await safeGit(['rev-parse', `origin/${repo.defaultBranch}`], local)).trim();
}

/** A failed `git` call that names a lock file of the clone, such as `.git/index.lock`. The path is in the message in each language of git. */
function isLockError(error: unknown): boolean {
  return isOrchError(error) && /\.git[\\/][^'\n]*\.lock\b/.test(error.message);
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
        try {
          await safeGit(['fetch', '--prune', 'origin'], gitOptions(repo, signal, dir, true));
          return await resetToOrigin(repo, dir, signal);
        } catch (error) {
          // A kill during a `git` call leaves its lock file, and then each later call fails. The clone is only a cache, so it is made again.
          if (!isLockError(error)) throw error;
        }
      }
      await clone(repo, dir, signal);
      return resetToOrigin(repo, dir, signal);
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
      const range = `${from}..${to}`;
      try {
        const log = await safeGit(['log', '--format=%h %ad %s', '--date=short', range, '--', ...paths], { cwd: dir });
        const diff = await safeGit(['diff', from, to, '--', ...paths], { cwd: dir });
        const status = lines(await safeGit(['diff', '--name-status', '--diff-filter=AD', from, to, '--', ...paths], { cwd: dir }));
        const named = (kind: string): string[] => status.filter((line) => line.startsWith(`${kind}\t`)).map((line) => line.slice(2));
        const clipped = diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n[The diff was cut at ${String(MAX_DIFF_CHARS)} characters]\n` : diff;
        return { log, diff: clipped, added: named('A'), deleted: named('D') };
      } catch {
        return { log: 'The history between the two commits is not available in the clone.', diff: '', added: [], deleted: [] };
      }
    },
  };
}
