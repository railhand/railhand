import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { LibraryFileRef } from '@railhand/core-api';
import { parse } from 'yaml';
import { withoutBom } from './rules.ts';

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
/** Folders of the pack that are not a technology: older files, installed packages and the pages for readers (`docs/`). */
const IGNORED_FOLDERS = new Set(['history', 'node_modules', 'docs']);

/** True when the reference names a Markdown file of a technology folder and cannot leave the library folder. */
export function isSafeRef(ref: LibraryFileRef): boolean {
  return SAFE_NAME.test(ref.technology) && SAFE_NAME.test(ref.file) && ref.file.endsWith('.md') && !ref.technology.includes('..') && !ref.file.includes('..');
}

/** The path of a library file inside a root folder. */
export function refPath(root: string, ref: LibraryFileRef): string {
  return join(root, ref.technology, ref.file);
}

/** Reads the `updated` date of the front matter, or `undefined` when there is none or it is not valid YAML. */
export function readUpdated(text: string): string | undefined {
  // The same rules as the front matter parser of the core: a byte order mark and spaces after `---` are allowed.
  const match = FRONT_MATTER.exec(withoutBom(text));
  if (match?.[1] === undefined) return undefined;
  try {
    const data: unknown = parse(match[1]);
    const updated = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).updated : undefined;
    if (updated instanceof Date) return updated.toISOString().slice(0, 10);
    return typeof updated === 'string' || typeof updated === 'number' ? String(updated) : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a file as text. A missing file gives `undefined`. */
export async function readTextOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined;
    throw error;
  }
}

/** Lists `<technology>/<file>.md` below a root folder. The folders `history` and `docs` and other files are ignored. */
export async function listLibrary(root: string): Promise<LibraryFileRef[]> {
  const refs: LibraryFileRef[] = [];
  const technologies = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !IGNORED_FOLDERS.has(entry.name) && SAFE_NAME.test(entry.name));
  for (const technology of technologies.map((entry) => entry.name).sort()) {
    // The same rule as for `read` and `write`, so `list` never names a file that they refuse.
    const files = (await readdir(join(root, technology), { withFileTypes: true })).filter((entry) => entry.isFile() && isSafeRef({ technology, file: entry.name }));
    for (const file of files.map((entry) => entry.name).sort()) {
      const updated = readUpdated((await readTextOrUndefined(join(root, technology, file))) ?? '');
      refs.push({ technology, file, ...(updated === undefined ? {} : { updated }) });
    }
  }
  return refs;
}
