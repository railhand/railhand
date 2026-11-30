import { FrontMatterError, type ParsedDoc } from './front-matter.ts';
import { readRaw, sha256, statOrUndefined } from './files.ts';

/** Turns the text of a file into a document. It throws `FrontMatterError` for bad YAML. */
export type ParseFn = (raw: string) => ParsedDoc;

/** A file that was read. */
export type Loaded =
  | { kind: 'missing' }
  | { kind: 'invalid'; reason: string; hash: string; mtimeMs: number }
  | { kind: 'ok'; doc: ParsedDoc; hash: string; mtimeMs: number };

interface Entry {
  size: number;
  mtimeMs: number;
  loaded: Loaded;
}

/**
 * Reads and parses files, and keeps the result while the modification time and the size stay the same.
 * The parse function is a seam: a test counts the calls to see that unchanged files are not parsed (AC-1107.2).
 */
export class DocCache {
  private readonly entries = new Map<string, Entry>();
  private readonly parse: ParseFn;

  constructor(parse: ParseFn) {
    this.parse = parse;
  }

  /** Reads one file. A file that did not change since the last call is not read and not parsed again. */
  async load(path: string): Promise<Loaded> {
    const info = await statOrUndefined(path);
    if (info === undefined) {
      this.entries.delete(path);
      return { kind: 'missing' };
    }
    const cached = this.entries.get(path);
    if (cached?.size === info.size && cached.mtimeMs === info.mtimeMs) return cached.loaded;
    const raw = await readRaw(path);
    if (raw === undefined) return { kind: 'missing' };
    const loaded = this.parseRaw(raw, sha256(raw), info.mtimeMs);
    this.entries.set(path, { size: info.size, mtimeMs: info.mtimeMs, loaded });
    return loaded;
  }

  /** Parses text that the caller already read. Nothing is cached. */
  parseRaw(raw: string, hash: string, mtimeMs: number): Loaded {
    try {
      return { kind: 'ok', doc: this.parse(raw), hash, mtimeMs };
    } catch (error) {
      if (error instanceof FrontMatterError) return { kind: 'invalid', reason: error.message, hash, mtimeMs };
      throw error;
    }
  }

  /** Forgets one file, for example after a write of this module. */
  forget(path: string): void {
    this.entries.delete(path);
  }
}

/** The hash and the modification time of a file, without parsing it. */
export async function fingerprint(path: string): Promise<{ hash: string; mtimeMs: number } | undefined> {
  const info = await statOrUndefined(path);
  if (info === undefined) return undefined;
  const raw = await readRaw(path);
  return raw === undefined ? undefined : { hash: sha256(raw), mtimeMs: info.mtimeMs };
}
