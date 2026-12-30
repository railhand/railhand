import { safeGit } from '../platform/safe-git.ts';

/**
 * A guard for the marks `skip-worktree` and `assume-unchanged` of the index. `git status` does not show a change of a
 * marked file, so an agent could leave a change that the read-only guard and the commit do not see.
 */

/** A cut list keeps the command line short enough for Windows. */
const PATHS_PER_CALL = 100;

/** The files of the index that have one of the two marks. */
export async function readMarkedFiles(checkout: string): Promise<ReadonlySet<string>> {
  // `ls-files -v` prints the tag `S` for skip-worktree and a lower case tag for assume-unchanged.
  const out = await safeGit(['ls-files', '-v', '-z'], { cwd: checkout });
  return new Set(out.split('\0').filter((entry) => /^[a-zS] /.test(entry)).map((entry) => entry.slice(2)));
}

/** Removes the marks of the files that had none in the saved state. Gives one text for each file. */
export async function clearNewMarks(checkout: string, before: ReadonlySet<string>): Promise<string[]> {
  const added = [...(await readMarkedFiles(checkout))].filter((path) => !before.has(path));
  for (let start = 0; start < added.length; start += PATHS_PER_CALL) {
    const paths = added.slice(start, start + PATHS_PER_CALL);
    // `git update-index` changes only one kind of mark in one call.
    for (const option of ['--no-skip-worktree', '--no-assume-unchanged']) await safeGit(['update-index', option, '--', ...paths], { cwd: checkout });
  }
  return added.map((path) => `${path} was marked to hide its changes, and the mark was removed`);
}
