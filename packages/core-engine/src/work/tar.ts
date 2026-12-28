/**
 * A small tar writer and reader for the archives of finished stories (FR-816). It knows regular files only, in the ustar format
 * with a PAX record for a long or non-ASCII path, so the system `tar` can read the result.
 */

const BLOCK = 512;
const NAME_BYTES = 100;
/** The largest size that the 11 octal digits of the header can hold. */
const MAX_SIZE = 8 ** 11 - 1;
const PRINTABLE_ASCII = /^[ -~]*$/;

/** One file of an archive. The path uses `/`. The time has whole seconds. */
export interface TarEntry {
  path: string;
  mtimeMs: number;
  data: Buffer;
}

/** The two empty blocks that end an archive. */
export const TAR_END: Buffer = Buffer.alloc(BLOCK * 2);

/** The zero bytes after a content of `size` bytes, up to the next block. */
export function tarPadding(size: number): Buffer {
  return Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);
}

function octal(header: Buffer, value: number, offset: number, length: number): void {
  header.write(value.toString(8).padStart(length - 1, '0'), offset, 'ascii');
}

/** The sum of the header bytes, with the checksum field counted as spaces. */
function checksumOf(header: Buffer): number {
  let sum = 0;
  for (const [index, byte] of header.entries()) sum += index >= 148 && index < 156 ? 32 : byte;
  return sum;
}

function block(name: string, size: number, seconds: number, type: string): Buffer {
  const header = Buffer.alloc(BLOCK);
  header.write(name, 0, NAME_BYTES, 'ascii');
  octal(header, 0o644, 100, 8);
  octal(header, 0, 108, 8);
  octal(header, 0, 116, 8);
  octal(header, size, 124, 12);
  octal(header, seconds, 136, 12);
  header.write(type, 156, 'ascii');
  header.write('ustar\u000000', 257, 'ascii');
  header.write(`${checksumOf(header).toString(8).padStart(6, '0')}\u0000 `, 148, 'ascii');
  return header;
}

/** One PAX record. Its length counts itself, so it can grow by one digit. */
function paxRecord(key: string, value: string): Buffer {
  const rest = ` ${key}=${value}\n`;
  const restBytes = Buffer.byteLength(rest);
  let length = restBytes;
  while (length !== restBytes + String(length).length) length = restBytes + String(length).length;
  return Buffer.from(`${String(length)}${rest}`);
}

/** The header blocks of one file. The caller writes the content and `tarPadding` after them. */
export function tarHeader(path: string, size: number, mtimeMs: number): Buffer {
  if (size > MAX_SIZE) throw new Error(`${path} is too large for an archive`);
  const seconds = Math.max(0, Math.floor(mtimeMs / 1000));
  if (Buffer.byteLength(path) <= NAME_BYTES && PRINTABLE_ASCII.test(path)) return block(path, size, seconds, '0');
  const record = paxRecord('path', path);
  const short = path.replaceAll(/[^ -~]/g, '_').slice(-NAME_BYTES);
  return Buffer.concat([block('PaxHeader', record.length, seconds, 'x'), record, tarPadding(record.length), block(short, size, seconds, '0')]);
}

function textOf(header: Buffer, offset: number, length: number): string {
  const field = header.subarray(offset, offset + length);
  const end = field.indexOf(0);
  return field.subarray(0, end < 0 ? length : end).toString('utf8');
}

function numberOf(header: Buffer, offset: number, length: number): number {
  return Number.parseInt(textOf(header, offset, length).trim() || '0', 8);
}

function paxPath(data: Buffer): string | undefined {
  let offset = 0;
  let path: string | undefined;
  while (offset < data.length) {
    const space = data.indexOf(32, offset);
    const length = Number(data.subarray(offset, space).toString('ascii'));
    if (space < 0 || !Number.isInteger(length) || length <= 0) throw new Error('The archive has a broken PAX record');
    const record = data.subarray(space + 1, offset + length - 1).toString('utf8');
    if (record.startsWith('path=')) path = record.slice('path='.length);
    offset += length;
  }
  return path;
}

interface Block {
  header: Buffer;
  data: Buffer;
  next: number;
}

function blockAt(tar: Buffer, offset: number): Block {
  const header = tar.subarray(offset, offset + BLOCK);
  if (header.length < BLOCK) throw new Error('The archive ends too early');
  if (numberOf(header, 148, 8) !== checksumOf(header)) throw new Error('The archive has a header with a wrong checksum');
  const size = numberOf(header, 124, 12);
  const start = offset + BLOCK;
  if (start + size > tar.length) throw new Error('The archive ends too early');
  return { header, data: tar.subarray(start, start + size), next: start + size + tarPadding(size).length };
}

/** The files of an archive that `tarHeader` wrote, in their order. A broken archive or another entry type is an error. */
export function readTar(tar: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let longPath: string | undefined;
  let offset = 0;
  while (tar.subarray(offset, offset + BLOCK).some((byte) => byte !== 0)) {
    const { header, data, next } = blockAt(tar, offset);
    const type = textOf(header, 156, 1);
    offset = next;
    if (type === 'x') {
      longPath = paxPath(data);
      continue;
    }
    if (type !== '0') throw new Error(`The archive has an entry of the type "${type}", which is not supported`);
    entries.push({ path: longPath ?? textOf(header, 0, NAME_BYTES), mtimeMs: numberOf(header, 136, 12) * 1000, data });
    longPath = undefined;
  }
  return entries;
}
