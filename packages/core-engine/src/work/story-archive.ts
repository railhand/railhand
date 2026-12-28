import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, open, readFile, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import type { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { brotliDecompress, constants, createBrotliCompress, createBrotliDecompress } from 'node:zlib';
import { renameWithRetry } from '../platform/files.ts';
import { hasWork, scanStoryFolder } from './story-scan.ts';
import type { StoryScan } from './story-scan.ts';
import { readTar, TAR_END, tarHeader, tarPadding } from './tar.ts';
import type { TarEntry } from './tar.ts';

const decompressAll = promisify(brotliDecompress);

/** Options of `cleanStoryFolder`. */
export interface ArchiveOptions {
  /** Stops the cleanup. The files that are not yet in a checked archive stay. */
  signal?: AbortSignal;
  /** Test seam: reads a file of the story. Default `readFile`. */
  read?: (path: string) => Promise<Buffer>;
  /** Test seam: the stream that undoes the compression in the check. Default Brotli. */
  decompress?: () => Transform;
}

/** What one cleanup of a story folder did. */
export interface CleanResult {
  /** The number of deleted `agent.log` files. */
  deletedLogs: number;
  /** The number of files that went into the new archive. */
  archivedFiles: number;
  bytesBefore: number;
  bytesAfter: number;
}

/** A file as it was when it was read. */
interface Source {
  path: string;
  size: number;
  mtimeMs: number;
}

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

const signalOf = (options: ArchiveOptions): { signal?: AbortSignal } => (options.signal === undefined ? {} : { signal: options.signal });

/** Deletes a file, a link or a folder. A link is removed and never followed. The retries are for Windows. */
function remove(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

async function readSource(dir: string, path: string, options: ArchiveOptions): Promise<{ source: Source; data: Buffer }> {
  options.signal?.throwIfAborted();
  const full = join(dir, path);
  const { size, mtimeMs } = await lstat(full);
  const data = await (options.read ?? readFile)(full);
  return { source: { path, size, mtimeMs }, data };
}

/** The files of the archives of a folder. A later archive wins. */
export async function readArchives(dir: string, names: readonly string[], options: ArchiveOptions = {}): Promise<Map<string, TarEntry>> {
  const entries = new Map<string, TarEntry>();
  for (const name of names) {
    options.signal?.throwIfAborted();
    for (const entry of readTar(await decompressAll(await readFile(join(dir, name))))) entries.set(entry.path, entry);
  }
  return entries;
}

/** Splits the files into the ones that an archive already holds with the same content and the new ones (AC-816.5). */
async function splitHeld(dir: string, scan: StoryScan, options: ArchiveOptions): Promise<{ held: Source[]; fresh: string[] }> {
  if (scan.files.length === 0 || scan.archives.length === 0) return { held: [], fresh: scan.files };
  const entries = await readArchives(dir, scan.archives.map((archive) => archive.name), options);
  const held: Source[] = [];
  const fresh: string[] = [];
  for (const path of scan.files) {
    const entry = entries.get(path);
    const read = entry === undefined ? undefined : await readSource(dir, path, options);
    if (read !== undefined && entry !== undefined && sha256(read.data) === sha256(entry.data)) held.push(read.source);
    else fresh.push(path);
  }
  return { held, fresh };
}

/** The bytes of the tar stream of the files. It notes each file and adds each chunk to `hash`. */
async function* tarChunks(dir: string, paths: readonly string[], options: ArchiveOptions, written: Source[], hash: ReturnType<typeof createHash>): AsyncGenerator<Buffer> {
  for (const path of paths) {
    const { source, data } = await readSource(dir, path, options);
    written.push(source);
    for (const chunk of [tarHeader(path, data.length, source.mtimeMs), data, tarPadding(data.length)]) {
      if (chunk.length === 0) continue;
      hash.update(chunk);
      yield chunk;
    }
  }
  hash.update(TAR_END);
  yield TAR_END;
}

async function digestOf(file: string, options: ArchiveOptions): Promise<string> {
  const hash = createHash('sha256');
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      done();
    },
  });
  await pipeline(createReadStream(file), options.decompress?.() ?? createBrotliDecompress(), sink, signalOf(options));
  return hash.digest('hex');
}

async function flush(file: string): Promise<void> {
  const handle = await open(file, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Writes the files into a new archive (AC-816.4). The archive goes to a temp file, is flushed and decompressed again.
 * Only an archive with the same SHA-256 gets its name. A failure removes the temp file and deletes nothing.
 */
async function writeArchive(dir: string, name: string, paths: readonly string[], options: ArchiveOptions): Promise<Source[]> {
  options.signal?.throwIfAborted();
  const temp = join(dir, `.story-archive.${randomBytes(6).toString('hex')}.tmp`);
  const written: Source[] = [];
  const hash = createHash('sha256');
  const params = { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS };
  try {
    const source = Readable.from(tarChunks(dir, paths, options, written, hash));
    await pipeline(source, createBrotliCompress({ params }), createWriteStream(temp, { flags: 'wx' }), signalOf(options));
    await flush(temp);
    if ((await digestOf(temp, options)) !== hash.digest('hex')) throw new Error(`The new archive of ${dir} has a wrong SHA-256 after the decompression`);
    await renameWithRetry(temp, join(dir, name));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return written;
}

/** The name after the highest number, so an archive is never overwritten and the number order is the time order. */
function nextArchiveName(scan: StoryScan): string {
  const last = scan.archives.at(-1)?.number ?? 0;
  return last === 0 ? 'story-archive.tar.br' : `story-archive-${String(last + 1)}.tar.br`;
}

/** Deletes an archived file, but not one that changed after it was read. */
async function removeUnchanged(dir: string, source: Source): Promise<void> {
  const full = join(dir, source.path);
  const stats = await lstat(full);
  if (stats.isFile() && stats.size === source.size && stats.mtimeMs === source.mtimeMs) await remove(full);
}

/** Puts the files into an archive and deletes the originals. Returns the number of files in the new archive. */
async function archiveFiles(dir: string, scan: StoryScan, options: ArchiveOptions): Promise<number> {
  const { held, fresh } = await splitHeld(dir, scan, options);
  const written = fresh.length === 0 ? [] : await writeArchive(dir, nextArchiveName(scan), fresh, options);
  for (const source of [...held, ...written]) await removeUnchanged(dir, source);
  return written.length;
}

/**
 * Cleans the folder of a finished story (FR-816). First the logs, the `pi-agent/` folders and the links go, so the cleanup also
 * works on a full disk. Then all other files go into a Brotli compressed tar archive. `story.md`, `logs/run-log.jsonl` and the
 * archives stay. Returns `undefined` when `dir` is not a real folder or has nothing to clean. The caller decides that the story
 * is finished and writes the run log event.
 */
export async function cleanStoryFolder(dir: string, options: ArchiveOptions): Promise<CleanResult | undefined> {
  const scan = await scanStoryFolder(dir);
  if (scan === undefined || !hasWork(scan)) return undefined;
  for (const path of [...scan.logs, ...scan.secretDirs, ...scan.links, ...scan.temps]) await remove(join(dir, path));
  const archivedFiles = await archiveFiles(dir, scan, options);
  // A folder that still has a file stays, because `rmdir` refuses it.
  for (const path of scan.dirs) await rmdir(join(dir, path)).catch(() => undefined);
  const after = await scanStoryFolder(dir);
  return { deletedLogs: scan.logs.length, archivedFiles, bytesBefore: scan.bytes, bytesAfter: after?.bytes ?? 0 };
}
