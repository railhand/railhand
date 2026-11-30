import { readdir } from 'node:fs/promises';
import { isDir } from '../platform/files.ts';
import { workPaths } from '../work/layout.ts';
import { knowledgeDirOf } from './kinds.ts';

/** The repositories of the work folder that have a `knowledge/` folder, sorted by name. */
export async function knownRepositories(workDir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(workPaths(workDir).reposDir);
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const name of names.sort()) {
    if (await isDir(knowledgeDirOf(workDir, name))) found.push(name);
  }
  return found;
}
