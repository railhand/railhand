import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { expandPath } from '../platform/paths.ts';
import { isGitRepo, isInside } from './folders.ts';

/** At most this many repositories of one folder are listed. */
export const MAX_FOLDER_REPOSITORIES = 50;

/** The folders that a path of a story is checked against. */
export interface FolderGuard {
  home: string;
  /** The folders of Railhand: `workDir` and the managed clone root. */
  forbidden: readonly string[];
}

/** The repositories of a folder of a story, or why the folder is not opened. */
export type FolderRepositories = { repositories: string[]; isRepository: boolean } | { refused: string };

async function realOr(path: string): Promise<string> {
  return realpath(path).catch(() => path);
}

/** Why the real folder `real` must not be opened, or `undefined`. */
async function refusalOf(real: string, guard: FolderGuard): Promise<string | undefined> {
  // The file system root and the home folder or a folder above it hold far more than repositories.
  if (dirname(real) === real || isInside(real, await realOr(guard.home))) return 'the folder is too wide';
  for (const folder of guard.forbidden) {
    if (isInside(await realOr(folder), real)) return 'it is a folder of Railhand';
  }
  return undefined;
}

/** The repositories directly inside `folder`. A link is not a folder here, so the list never leaves `folder`. */
async function childRepositories(folder: string, guard: FolderGuard): Promise<string[]> {
  const entries = (await readdir(folder, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory());
  const repositories: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(folder, entry.name);
    if (repositories.length < MAX_FOLDER_REPOSITORIES && (await isGitRepo(path)) && (await refusalOf(path, guard)) === undefined) repositories.push(path);
  }
  return repositories;
}

/**
 * Checks a folder that the text of a story names and finds its repositories (AC-808.10, AC-808.11). The text can come from
 * another person, so the checks use the real path, and a folder without a git repository is not opened at all.
 */
export async function repositoriesOfFolder(written: string, guard: FolderGuard): Promise<FolderRepositories> {
  // Checked on the written text: on Windows the first question about a network path already logs in at its server.
  if (/^[\\/]{2}/.test(written)) return { refused: 'it is a network path' };
  const expanded = expandPath(written, { home: guard.home });
  if (!isAbsolute(expanded) || expanded.includes('\0')) return { refused: 'it is not an absolute path' };
  const real = await realpath(expanded).catch(() => undefined);
  if (real === undefined || !(await stat(real)).isDirectory()) return { refused: 'the folder does not exist' };
  const refused = await refusalOf(real, guard);
  if (refused !== undefined) return { refused };
  if (await isGitRepo(real)) return { repositories: [real], isRepository: true };
  const repositories = await childRepositories(real, guard);
  return repositories.length === 0 ? { refused: 'it has no git repository' } : { repositories, isRepository: false };
}
