import { safeGit } from '../platform/safe-git.ts';

/** HEAD and the changed files of a repository. The call writes nothing, not even the index. */
async function stateOf(path: string): Promise<string> {
  const head = await safeGit(['rev-parse', 'HEAD'], { cwd: path }).catch(() => '');
  const status = await safeGit(['--no-optional-locks', 'status', '--porcelain'], { cwd: path }).catch(() => '');
  return `${head}\n${status}`;
}

/**
 * Remembers the state of the related repositories of the user before a run. The function that it returns gives the folders
 * that are changed now (AC-808.19). Nothing is reverted, because the user can work in these folders at the same time.
 */
export async function watchRelated(paths: readonly string[]): Promise<() => Promise<string[]>> {
  const before = new Map<string, string>();
  for (const path of paths) before.set(path, await stateOf(path));
  return async () => {
    const changed: string[] = [];
    for (const [path, state] of before) if ((await stateOf(path)) !== state) changed.push(path);
    return changed;
  };
}
