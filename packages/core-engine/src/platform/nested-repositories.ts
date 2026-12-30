import { lstat, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode, OrchError } from '@railhand/core-api';

/**
 * A check of the repositories inside a checkout, for example submodules. Git lists each of them as a gitlink in the index.
 * `git status`, `diff`, `add` and other commands start a second `git` inside such a folder, and that one reads the config of
 * the nested repository. An agent can write it, and `safeGit` cannot turn off keys that it did not read. So no such command
 * runs when a nested repository has a key that can run a program (D-37, fail closed).
 */

/** Runs a `git` call in `cwd`. The caller makes sure that the call runs no program. */
export type FolderGit = (args: string[], cwd: string) => Promise<string>;

/** Git uses the repository of exactly this folder, and never one of a folder above it. */
const OWN_REPOSITORY = '--git-dir=.git';

function refusal(folder: string, problem: string): OrchError {
  return new OrchError('permanent', `The nested repository ${JSON.stringify(folder)} ${problem}, so no git command that looks into it runs. Fix or remove that folder.`, { system: 'git' });
}

/** True when the folder has a `.git` file or folder. Without one git does not look into it. */
async function hasGitEntry(folder: string): Promise<boolean> {
  try {
    await lstat(join(folder, '.git'));
    return true;
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw refusal(folder, `cannot be read (${code ?? 'unknown error'})`);
  }
}

/** Two paths of the same folder give the same text. */
async function folderId(path: string): Promise<string> {
  const info = await stat(path, { bigint: true });
  return `${String(info.dev)}:${String(info.ino)}`;
}

/** The nested repositories of the index of `folder` that are checked out. */
async function nestedFolders(folder: string, repository: string[], git: FolderGit): Promise<string[]> {
  // The work tree that git uses. `core.worktree` can point it to another folder.
  const top = (await git([...repository, 'rev-parse', '--show-toplevel'], folder)).replace(/\r?\n$/, '');
  // `:/` lists the whole index, also when `folder` is below the top. `--full-name` gives paths that start at the top.
  const out = await git([...repository, 'ls-files', '-s', '-z', '--full-name', '--', ':/'], folder);
  const gitlinks = out.split('\0').filter((line) => line.startsWith('160000 '));
  const found: string[] = [];
  // A gitlink with a conflict has more than one line.
  for (const path of new Set(gitlinks.map((line) => line.slice(line.indexOf('\t') + 1)))) {
    const nested = join(top, path);
    // Bytes that are not UTF-8 are lost in the output, so the folder would not be found here, although git finds it.
    if (path.includes('\uFFFD')) throw refusal(nested, 'has a name that cannot be read');
    if (await hasGitEntry(nested)) found.push(nested);
  }
  return found;
}

/** Refuses a nested repository with a local or worktree config key that matches `patterns`. */
async function checkConfig(folder: string, patterns: readonly RegExp[], git: FolderGit): Promise<void> {
  // The output is a list of pairs: the scope of a key, then the key.
  const parts = (await git([OWN_REPOSITORY, 'config', '--list', '-z', '--show-scope', '--name-only'], folder)).split('\0');
  const key = parts.find((name, index) => index % 2 === 1 && (parts[index - 1] === 'local' || parts[index - 1] === 'worktree') && patterns.some((pattern) => pattern.test(name)));
  if (key !== undefined) throw refusal(folder, `has the git setting ${JSON.stringify(key)}, which can run a program`);
}

/**
 * Checks each nested repository of the checkout in `cwd`, also the ones inside a nested repository. It throws a
 * `permanent` error when a local or worktree config key of one of them matches `patterns`. Folders that are not in the
 * index, such as ignored folders, are not looked at, because git does not run a command inside them.
 */
export async function assertSafeNestedRepositories(cwd: string, patterns: readonly RegExp[], git: FolderGit): Promise<void> {
  const seen = new Set<string>();
  const queue: { folder: string; repository: string[] }[] = [{ folder: cwd, repository: [] }];
  // The list grows while it is read, so each level is checked.
  for (const { folder, repository } of queue) {
    for (const nested of await nestedFolders(folder, repository, git)) {
      const id = await folderId(nested);
      // A link can lead back to a folder that was checked already, and the check would never end.
      if (seen.has(id)) throw refusal(nested, 'is reached a second time, for example through a link');
      seen.add(id);
      await checkConfig(nested, patterns, git);
      queue.push({ folder: nested, repository: [OWN_REPOSITORY] });
    }
  }
}
