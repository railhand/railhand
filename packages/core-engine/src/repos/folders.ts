import { stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

/** The `git` call of the search for related repositories. `safeGit` of the platform is the default. */
export type GitCall = (args: string[], cwd: string) => Promise<string>;

export async function isGitRepo(dir: string): Promise<boolean> {
  return stat(join(dir, '.git')).then(() => true, () => false);
}

/** True when `dir` is `root` or a folder inside it. */
export function isInside(root: string, dir: string): boolean {
  const path = relative(root, dir);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function remoteName(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:\\]/).at(-1) ?? '';
}

/** The first of the repositories whose `origin` has this repository name. */
export async function findByOrigin(folders: readonly string[], name: string, git: GitCall): Promise<string | undefined> {
  for (const folder of folders) {
    const url = await git(['remote', 'get-url', 'origin'], folder).catch(() => '');
    if (remoteName(url) === name) return folder;
  }
  return undefined;
}
