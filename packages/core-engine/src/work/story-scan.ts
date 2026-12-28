import { lstat, readdir } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import { join } from 'node:path';
import { errorCode } from '@railhand/core-api';

/** The names of the archives that the cleanup writes. The group is the number, the first archive has none. */
export const ARCHIVE_NAME = /^story-archive(?:-([1-9]\d*))?\.tar\.br$/;
/** Every archive that stays in the story folder, also one that a person renamed. */
const KEPT_ARCHIVE = /^story-archive.*\.tar\.br$/;
/** The temp file of an archive that a stopped cleanup left. */
const TEMP_ARCHIVE = /^\.story-archive\.[0-9a-f]+\.tmp$/;

/** What a story folder holds, seen by the cleanup (FR-816). Paths are relative to the folder and use `/`. */
export interface StoryScan {
  /** The `agent.log` files of the run folders. */
  logs: string[];
  /** The `pi-agent/` folders of the run folders. They can hold credentials. */
  secretDirs: string[];
  /** Links and special files. They are never opened or followed. */
  links: string[];
  /** Left temp files of an archive. */
  temps: string[];
  /** The files that go into the archive. */
  files: string[];
  /** The folders, a deeper one before its parent. */
  dirs: string[];
  /** The archives of the cleanup, in number order. */
  archives: { name: string; number: number }[];
  /** The size of all regular files. */
  bytes: number;
  /** The newest modification time of the files. */
  newestMs: number;
}

/** True for a path that every system and the unpack step can write. */
export function isPortablePath(path: string): boolean {
  return !path.includes('\\') && !path.includes(':') && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** True when the folder of `parts` is a run folder, `logs/agents/<unit id>`. */
function inRunFolder(parts: readonly string[]): boolean {
  return parts.length >= 4 && parts.at(-4) === 'logs' && parts.at(-3) === 'agents';
}

/** The list that a regular file belongs to, or `undefined` for a file that stays. */
function listOf(scan: StoryScan, path: string): string[] | undefined {
  const parts = path.split('/');
  if (inRunFolder(parts) && parts.at(-1) === 'agent.log') return scan.logs;
  if (parts.length === 1 && TEMP_ARCHIVE.test(path)) return scan.temps;
  if (path === 'story.md' || path === 'logs/run-log.jsonl' || (parts.length === 1 && KEPT_ARCHIVE.test(path))) return undefined;
  return isPortablePath(path) ? scan.files : undefined;
}

async function addFile(scan: StoryScan, full: string, path: string): Promise<void> {
  const stats = await lstat(full);
  scan.bytes += stats.size;
  scan.newestMs = Math.max(scan.newestMs, stats.mtimeMs);
  const archive = ARCHIVE_NAME.exec(path);
  if (archive !== null) scan.archives.push({ name: path, number: Number(archive[1] ?? '1') });
  listOf(scan, path)?.push(path);
}

/** Adds the size of the files below a folder that is deleted as a whole. Links are not followed. */
async function addSize(scan: StoryScan, dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await addSize(scan, join(dir, entry.name));
    else if (entry.isFile()) scan.bytes += (await lstat(join(dir, entry.name))).size;
  }
}

async function visit(scan: StoryScan, root: string, parent: string, entry: Dirent): Promise<void> {
  const path = parent === '' ? entry.name : `${parent}/${entry.name}`;
  const full = join(root, path);
  if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) {
    scan.links.push(path);
  } else if (entry.isFile()) {
    await addFile(scan, full, path);
  } else if (entry.name === 'pi-agent' && inRunFolder(path.split('/'))) {
    scan.secretDirs.push(path);
    await addSize(scan, full);
  } else {
    await walk(scan, root, path);
    scan.dirs.push(path);
  }
}

async function walk(scan: StoryScan, root: string, parent: string): Promise<void> {
  const entries = await readdir(join(root, parent), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) await visit(scan, root, parent, entry);
}

async function statOf(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** Reads a story folder without following a link. `undefined` when `dir` is not a real folder. */
export async function scanStoryFolder(dir: string): Promise<StoryScan | undefined> {
  if ((await statOf(dir))?.isDirectory() !== true) return undefined;
  const scan: StoryScan = { logs: [], secretDirs: [], links: [], temps: [], files: [], dirs: [], archives: [], bytes: 0, newestMs: 0 };
  await walk(scan, dir, '');
  scan.archives.sort((a, b) => a.number - b.number);
  return scan;
}

/** True when the cleanup has something to delete or to archive. */
export function hasWork(scan: StoryScan): boolean {
  return [scan.logs, scan.secretDirs, scan.links, scan.temps, scan.files].some((list) => list.length > 0);
}
