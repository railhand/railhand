import { mkdir, readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { OrchError, errorCode } from '@railhand/core-api';
import { atomicWrite, normalizeNewlines, renameWithRetry } from '../platform/files.ts';
import { metaOf, parseDocument } from './frontmatter.ts';
import type { Document } from './frontmatter.ts';
import type { KnowledgeMeta } from './types.ts';

/** A knowledge file that was read. `meta` is missing when the front matter is not complete. */
export interface KnowledgeFile {
  name: string;
  text: string;
  doc: Document | undefined;
  meta: KnowledgeMeta | undefined;
}

/** The label of a time in a file name: `:` becomes `-` (AC-507.3). */
export function timeLabel(time: string): string {
  return time.replaceAll(':', '-');
}

/** The file name in `history/` of a file: `profile.md` and `2026-10-18T09:12:00Z` give `profile-2026-10-18T09-12-00Z.md`. */
export function historyName(name: string, updated: string): string {
  const stem = name.replace(/\.[^./]+$/, '').replaceAll('/', '-');
  const ext = /\.[^./]+$/.exec(name)?.[0] ?? '';
  return `${stem}-${timeLabel(updated)}${ext}`;
}

/** Reads, writes and archives the files of `<workDir>/repos/<repository>/knowledge/`. Writes are atomic (AC-505.4). */
export class KnowledgeStore {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  /** The folder `history/`. */
  get historyDir(): string {
    return join(this.dir, 'history');
  }

  /** The path of a file by its relative name. A name with `..`, an empty part, a backslash or a drive letter is refused (it must stay inside the folder). */
  path(name: string): string {
    const parts = name.split('/');
    if (parts.some((part) => part === '' || part === '.' || part === '..' || /[\\:\0]/.test(part))) {
      throw new OrchError('permanent', `"${name}" is not a valid knowledge file name`, { system: 'knowledge' });
    }
    return join(this.dir, ...parts);
  }

  /** Reads a file by its relative name such as `profile.md` or `best-practices/kotlin.md`. A missing file gives `undefined`. */
  async read(name: string): Promise<KnowledgeFile | undefined> {
    let text: string;
    try {
      text = normalizeNewlines(await readFile(this.path(name), 'utf8'));
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined;
      throw error;
    }
    const doc = parseDocument(text);
    return { name, text, doc, meta: doc === undefined ? undefined : metaOf(doc.data) };
  }

  /** The text of a file at one `updated` time: the current file, or its copy in `history/`. */
  async readVersion(name: string, updated: string): Promise<string | undefined> {
    const current = await this.read(name);
    if (current?.meta?.updated === updated) return current.text;
    try {
      return normalizeNewlines(await readFile(join(this.historyDir, historyName(name, updated)), 'utf8'));
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined;
      throw error;
    }
  }

  async write(name: string, text: string): Promise<void> {
    await atomicWrite(this.path(name), text);
  }

  /** The path in `history/` of the version of a file that was read, with its `updated` time or else `fallbackLabel`. */
  private historyPath(file: KnowledgeFile, fallbackLabel: string): string {
    return join(this.historyDir, historyName(file.name, file.meta?.updated ?? fallbackLabel));
  }

  /**
   * Copies a file to `history/` before a new text replaces it. The current file stays, so a reader never finds it missing,
   * also not after a kill between the copy and the write (AC-507.3). The name is as in `archive`.
   */
  async copyToHistory(name: string, fallbackLabel: string): Promise<void> {
    const file = await this.read(name);
    if (file !== undefined) await atomicWrite(this.historyPath(file, fallbackLabel), file.text);
  }

  /**
   * Moves a file that is no longer used to `history/` with the `updated` time in its name, for example `profile-2026-10-18T09-12-00Z.md`.
   * The file `best-practices/kotlin.md` becomes `best-practices-kotlin-<time>.md`.
   * `fallbackLabel` is used when the file has no `updated` time.
   */
  async archive(name: string, fallbackLabel: string): Promise<void> {
    const file = await this.read(name);
    if (file === undefined) return;
    const target = this.historyPath(file, fallbackLabel);
    await mkdir(dirname(target), { recursive: true });
    await renameWithRetry(this.path(name), target);
  }

  /** The technology names that have a file in `best-practices/`. */
  async listBestPractices(): Promise<string[]> {
    try {
      const entries = await readdir(join(this.dir, 'best-practices'));
      return entries.filter((entry) => entry.endsWith('.md')).map((entry) => entry.slice(0, -3)).sort();
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return [];
      throw error;
    }
  }
}
