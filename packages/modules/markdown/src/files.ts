import { createHash, randomBytes } from 'node:crypto';
import { link, readdir, readFile, rm, stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import type { ModuleContext } from '@railhand/core-api';
import { toLf } from './front-matter.ts';

/** True when the error is "file or folder does not exist". */
export function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** Gives the stats of a path, or undefined when it does not exist. */
export async function statOrUndefined(path: string): Promise<Stats | undefined> {
  try {
    return await stat(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/** Reads a file as it is. Returns undefined when it does not exist. */
export async function readRaw(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/** Reads a text file with LF line breaks. Returns undefined when it does not exist. */
export async function readText(path: string): Promise<string | undefined> {
  const raw = await readRaw(path);
  return raw === undefined ? undefined : toLf(raw);
}

/** The names in a folder. An unknown folder gives an empty list. */
export async function listNames(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).sort();
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/** SHA-256 of bytes or text, as hex. */
export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Writes bytes (or text as UTF-8 bytes, so line breaks stay as they are) atomically through the core (D-30). */
export async function writeBytes(ctx: ModuleContext, path: string, data: string | Uint8Array): Promise<void> {
  await ctx.fs.writeFileAtomic(path, typeof data === 'string' ? new TextEncoder().encode(data) : data);
}

/** Writes UTF-8 text with LF line breaks (AC-1110.3). Skips the write when the file already has this text. */
export async function writeText(ctx: ModuleContext, path: string, text: string): Promise<boolean> {
  const clean = toLf(text);
  if ((await readRaw(path)) === clean) return false;
  await ctx.fs.writeFileAtomic(path, clean);
  return true;
}

/**
 * Creates a text file only when it does not exist. Returns true when it was created.
 * The text goes to a temp file first, and a hard link makes it the target. The link fails when the target exists,
 * so a file that a person may have changed is never replaced, also when two writers run at the same time.
 */
export async function writeTextIfMissing(ctx: ModuleContext, path: string, text: string): Promise<boolean> {
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await ctx.fs.writeFileAtomic(temp, toLf(text));
    await link(temp, path);
    return true;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'EEXIST') return false;
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}

/** Runs tasks with the same name one after the other. Used for read-modify-write of one file. */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  async run<T>(name: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(name) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.catch(() => undefined);
    this.tails.set(name, tail);
    try {
      return await result;
    } finally {
      if (this.tails.get(name) === tail) this.tails.delete(name);
    }
  }
}
