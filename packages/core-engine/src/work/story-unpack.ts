import { randomBytes } from 'node:crypto';
import { lstat, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { renameWithRetry } from '../platform/files.ts';
import { readArchives } from './story-archive.ts';
import { isPortablePath, scanStoryFolder } from './story-scan.ts';
import type { TarEntry } from './tar.ts';

/** An error of a wrong call of a cleanup command: exit code 2. */
export function refused(message: string): OrchError {
  return new OrchError('permanent', message, { system: 'work', details: { exitCode: 2 } });
}

async function writeEntries(folder: string, entries: Iterable<TarEntry>): Promise<void> {
  await mkdir(folder);
  for (const entry of entries) {
    const file = join(folder, ...entry.path.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, entry.data, { flag: 'wx' });
    const time = new Date(entry.mtimeMs);
    await utimes(file, time, time);
  }
}

/**
 * Writes the files of all archives of a story folder to `target`, in number order (AC-816.11). Every entry is checked before
 * the first write. The files go to a temp folder that is renamed, so a failed call leaves no target. Returns the number of files.
 */
export async function unpackStory(dir: string, target: string): Promise<number> {
  const names = (await scanStoryFolder(dir))?.archives.map((archive) => archive.name) ?? [];
  if (names.length === 0) throw refused(`${dir} has no archive`);
  if (await lstat(target).then(() => true, () => false)) throw refused(`${target} already exists. Move or delete it first`);
  const entries = await readArchives(dir, names);
  const wrong = [...entries.keys()].find((path) => !isPortablePath(path));
  if (wrong !== undefined) throw new OrchError('permanent', `The archive entry "${wrong}" is not allowed`, { system: 'work' });
  await mkdir(dirname(target), { recursive: true });
  const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeEntries(temp, entries.values());
    await renameWithRetry(temp, target);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
  return entries.size;
}
