import { errorCode } from '@railhand/core-api';
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** Waits before each retry of `rename` on Windows (AC-806.1). */
export const RENAME_RETRY_WAITS_MS: readonly number[] = [50, 100, 200, 400, 800];

/** Parts of `atomicWrite` that a test can replace. */
export interface FileOps {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  /** The exact file mode of the new file, for example `0o600` for a token. The system umask does not change it. */
  mode?: number;
}

/** Turns CRLF and lone CR into LF. */
export function normalizeNewlines(text: string): string {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

/** Reads a UTF-8 file. A BOM is removed and CRLF becomes LF (AC-806.2). */
export async function readText(path: string): Promise<string> {
  const text = await readFile(path, 'utf8');
  return normalizeNewlines(text.startsWith('﻿') ? text.slice(1) : text);
}

/** True when the path is a folder. A missing path is not. */
export async function isDir(path: string): Promise<boolean> {
  return stat(path).then((entry) => entry.isDirectory(), () => false);
}

/** Reads a UTF-8 file as it is. `undefined` when it cannot be read. */
export async function readOptional(path: string): Promise<string | undefined> {
  return readFile(path, 'utf8').catch(() => undefined);
}

function isBusy(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'EPERM' || code === 'EBUSY';
}

/**
 * Renames a file. On Windows it retries up to 5 times on `EPERM` or `EBUSY`,
 * because a virus scanner or an indexer may hold the file for a short time (AC-806.1).
 */
export async function renameWithRetry(from: string, to: string, ops: FileOps = {}): Promise<void> {
  const doRename = ops.rename ?? rename;
  const sleep = ops.sleep ?? ((ms: number) => delay(ms));
  const retries = (ops.platform ?? process.platform) === 'win32' ? RENAME_RETRY_WAITS_MS : [];
  for (let attempt = 0; ; attempt += 1) {
    try {
      await doRename(from, to);
      return;
    } catch (error) {
      const wait = retries[attempt];
      if (wait === undefined || !isBusy(error)) throw error;
      await sleep(wait);
    }
  }
}

/**
 * Writes a file in a temp file of the same folder and renames it (AC-806.1).
 * Text is written as UTF-8 with LF. Bytes are written as they are.
 * A reader sees the old or the new content, never a part of it. The folder is made when it is missing.
 */
export async function atomicWrite(path: string, content: string | Uint8Array, ops: FileOps = {}): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(temp, 'w', ops.mode);
  try {
    // `open` cuts the mode with the umask, so an old mode such as 664 would become 644 (AC-216.4).
    if (ops.mode !== undefined) await handle.chmod(ops.mode);
    await (typeof content === 'string' ? handle.writeFile(normalizeNewlines(content), 'utf8') : handle.writeFile(content));
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(temp, { force: true });
    throw error;
  }
  await handle.close();
  try {
    await renameWithRetry(temp, path, ops);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
