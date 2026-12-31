import { createReadStream } from 'node:fs';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { isRegularFileInside } from '../platform/regular-file.ts';
import { safeGit } from '../platform/safe-git.ts';
import { parseHeaderPaths, quotePath, readPathToken } from './diff-paths.ts';

/** One changed line of a diff. `line` is the line number in the new file (added) or the old file (removed). */
export interface DiffLine {
  line: number;
  text: string;
}

/** The changes of one file. */
export interface FileDiff {
  path: string;
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  binary: boolean;
  added: DiffLine[];
  removed: DiffLine[];
  addedCount: number;
  removedCount: number;
}

const HEADER_START = 'diff --git ';
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function emptyFile(path: string): FileDiff {
  return { path, status: 'modified', binary: false, added: [], removed: [], addedCount: 0, removedCount: 0 };
}

function stripPrefix(text: string): string {
  const path = readPathToken(text) ?? text;
  return path.startsWith('a/') || path.startsWith('b/') ? path.slice(2) : path;
}

/** Reads a `diff --git` line. A line that cannot be read is an error, so a changed file never escapes the gates. */
function readHeader(line: string): { oldPath: string; newPath: string } | undefined {
  if (!line.startsWith(HEADER_START)) return undefined;
  const paths = parseHeaderPaths(line.slice(HEADER_START.length));
  if (paths === undefined) throw new Error(`cannot read the diff header: ${line}`);
  return paths;
}

function applyHeaderLine(file: FileDiff, line: string): boolean {
  if (line.startsWith('new file mode')) file.status = 'added';
  else if (line.startsWith('deleted file mode')) file.status = 'deleted';
  else if (line.startsWith('rename from ')) {
    file.status = 'renamed';
    file.oldPath = readPathToken(line.slice('rename from '.length)) ?? line.slice('rename from '.length);
  } else if (line.startsWith('rename to ')) file.path = readPathToken(line.slice('rename to '.length)) ?? line.slice('rename to '.length);
  else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) file.binary = true;
  else if (line.startsWith('--- ')) {
    const target = line.slice(4);
    if (target !== '/dev/null' && file.status === 'deleted') file.path = stripPrefix(target);
  } else if (line.startsWith('+++ ')) {
    const target = line.slice(4);
    if (target !== '/dev/null') file.path = stripPrefix(target);
  } else return false;
  return true;
}

/** Reads a unified diff of `git diff -U0` (or with more context). Paths use `/`. */
export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | undefined;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const header = readHeader(line);
    if (header !== undefined) {
      current = emptyFile(header.newPath);
      files.push(current);
      inHunk = false;
      continue;
    }
    if (current === undefined) continue;
    const hunk = HUNK.exec(line);
    if (hunk !== null) {
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!inHunk) {
      applyHeaderLine(current, line);
    } else if (line.startsWith('+')) {
      current.added.push({ line: newLine, text: line.slice(1) });
      current.addedCount += 1;
      newLine += 1;
    } else if (line.startsWith('-')) {
      current.removed.push({ line: oldLine, text: line.slice(1) });
      current.removedCount += 1;
      oldLine += 1;
    } else if (line.startsWith(' ')) {
      oldLine += 1;
      newLine += 1;
    }
  }
  return files;
}

function linesOf(content: string): string[] {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function syntheticAdd(path: string, content: string): string {
  const lines = linesOf(content);
  const body = lines.map((line) => `+${line}`).join('\n');
  const quoted = quotePath(`b/${path}`);
  return `diff --git ${quotePath(`a/${path}`)} ${quoted}\nnew file mode 100644\n--- /dev/null\n+++ ${quoted}\n@@ -0,0 +1,${String(lines.length)} @@\n${body}\n`;
}

/** A new file over this size is not put into the diff text. */
const MAX_UNTRACKED_BYTES = 1_000_000;
/** The lines of a new file over this size are only counted. It is also the limit of the secret scan of a file (AC-408.7). */
export const MAX_LINES_BYTES = 50_000_000;

function binaryEntry(path: string): string {
  return `diff --git ${quotePath(`a/${path}`)} ${quotePath(`b/${path}`)}\nnew file mode 100644\nBinary files /dev/null and ${quotePath(`b/${path}`)} differ\n`;
}

/** The number of lines of a large file, read in parts. A binary file (it has a NUL byte) and a file that cannot be read give 0. */
async function countLines(file: string): Promise<number> {
  let lines = 0;
  let last: number | undefined;
  try {
    for await (const chunk of createReadStream(file)) {
      const part = chunk as Buffer;
      if (part.includes(0)) return 0;
      for (let at = part.indexOf('\n'); at >= 0; at = part.indexOf('\n', at + 1)) lines += 1;
      last = part.at(-1);
    }
  } catch {
    return 0;
  }
  // A last line without a line end is a line too.
  return last === undefined || last === 0x0a ? lines : lines + 1;
}

/** The added lines of a file that is too large to be in the diff text. `added` is empty when only the count is known. */
interface LargeFile {
  added: DiffLine[];
  addedCount: number;
}

/**
 * Reads the lines of a large file, so the checks of the gates see them, for example a skipped test (AC-408.3).
 * A binary file (it has a NUL byte) and a file that cannot be read have no lines.
 */
async function readLargeFile(file: string, size: number): Promise<LargeFile> {
  if (size > MAX_LINES_BYTES) return { added: [], addedCount: await countLines(file) };
  const content = await readFile(file, 'utf8').catch(() => undefined);
  if (content === undefined || content.includes('\0')) return { added: [], addedCount: 0 };
  const added = linesOf(content).map((text, index) => ({ line: index + 1, text: text.endsWith('\r') ? text.slice(0, -1) : text }));
  return { added, addedCount: added.length };
}

/** What one untracked file adds to the diff. `large` is set for a file that is too large to be in the text. */
interface UntrackedEntry {
  text: string;
  large?: LargeFile;
}

/** What an untracked file adds. A link is shown by its target and never followed. Anything that is not a regular file is never opened (a FIFO would block). */
async function untrackedEntry(checkout: string, path: string): Promise<UntrackedEntry> {
  const full = join(checkout, path);
  const info = await lstat(full).catch(() => undefined);
  if (info?.isSymbolicLink() === true) return { text: syntheticAdd(path, await readlink(full).catch(() => '')).replace('new file mode 100644', 'new file mode 120000') };
  if (info?.isFile() !== true) return { text: binaryEntry(path) };
  // The entry is "binary" in the text, so the text stays small, and the secret scan reads the file from disk.
  if (info.size > MAX_UNTRACKED_BYTES) return { text: binaryEntry(path), large: await readLargeFile(full, info.size) };
  const content = await readFile(full, 'utf8').catch(() => undefined);
  if (content === undefined || content.length > MAX_UNTRACKED_BYTES || content.includes('\0')) return { text: binaryEntry(path) };
  if (content.length > 0) return { text: syntheticAdd(path, content) };
  return { text: `diff --git ${quotePath(`a/${path}`)} ${quotePath(`b/${path}`)}\nnew file mode 100644\n` };
}

/** The diff of the untracked files. `large` has the lines of each file that is too large to be in the text. */
async function untrackedDiff(checkout: string): Promise<{ text: string; large: Map<string, LargeFile> }> {
  const out = await safeGit(['ls-files', '--others', '--exclude-standard', '-z'], { cwd: checkout });
  const parts: string[] = [];
  const large = new Map<string, LargeFile>();
  for (const path of out.split('\0').filter((entry) => entry !== '')) {
    const entry = await untrackedEntry(checkout, path);
    parts.push(entry.text);
    if (entry.large !== undefined) large.set(path, entry.large);
  }
  return { text: parts.join(''), large };
}

/** True when the file of the checkout has a NUL byte. A link and a missing file have none. */
async function hasNulByte(checkout: string, path: string): Promise<boolean> {
  const full = join(checkout, path);
  if (!(await isRegularFileInside(checkout, full))) return false;
  for await (const chunk of createReadStream(full)) if ((chunk as Buffer).includes(0)) return true;
  return false;
}

/**
 * A file with a NUL byte is binary, so its lines do not count for the size of the diff (AC-408.1). A new file that git does not
 * track yet counts the same way, so a file counts the same before and after the commit. The content decides, not `.gitattributes`.
 * The lines stay, so the other checks of the gates still read them.
 */
async function withoutBinaryCount(checkout: string, file: FileDiff): Promise<FileDiff> {
  if (file.addedCount + file.removedCount === 0) return file;
  const binary = file.removed.some((line) => line.text.includes('\0')) || (file.status !== 'deleted' && (await hasNulByte(checkout, file.path)));
  return binary ? { ...file, addedCount: 0, removedCount: 0 } : file;
}

/** The diff of the part against the merge base, as text and as parsed files. */
export interface CollectedDiff {
  mergeBase: string;
  text: string;
  files: FileDiff[];
}

/**
 * Collects the diff of the working tree (staged, unstaged and untracked files) against the merge base of `HEAD` and `baseRef` (AC-405.1).
 * It does not write to the checkout. A failed `git` call rejects with an `OrchError`.
 */
export async function collectDiff(checkout: string, baseRef: string): Promise<CollectedDiff> {
  const mergeBase = (await safeGit(['merge-base', 'HEAD', baseRef], { cwd: checkout })).trim();
  const tracked = await safeGit(['-c', 'core.quotepath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--text', '--src-prefix=a/', '--dst-prefix=b/', '-M', mergeBase], { cwd: checkout });
  const untracked = await untrackedDiff(checkout);
  // A large untracked file has no lines in the text, but the gates read and count its lines (AC-408.1, AC-408.3).
  const added = parseDiff(untracked.text).map((file) => ({ ...file, ...untracked.large.get(file.path) }));
  const changed: FileDiff[] = [];
  for (const file of parseDiff(tracked)) changed.push(await withoutBinaryCount(checkout, file));
  return { mergeBase, text: tracked + untracked.text, files: [...changed, ...added] };
}

/** Where a line of the diff text (1-based, as a tool reports it for standard input) is in the repository. Gives `undefined` for a header line. */
export function locateInDiff(text: string, target: number): { path: string; line: number } | undefined {
  let path: string | undefined;
  let newLine = 0;
  let inHunk = false;
  const lines = text.split('\n');
  for (let index = 0; index < lines.length && index < target; index += 1) {
    const line = lines[index] ?? '';
    const hunk = HUNK.exec(line);
    const header = readHeader(line);
    if (header !== undefined) {
      path = header.newPath;
      inHunk = false;
    } else if (hunk !== null) {
      newLine = Number(hunk[2]);
      inHunk = true;
    } else if (line.startsWith('+++ ') && !inHunk && line !== '+++ /dev/null') {
      path = stripPrefix(line.slice(4));
    } else if (inHunk && index + 1 === target) {
      return path === undefined ? undefined : { path, line: line.startsWith('-') ? Math.max(1, newLine) : newLine };
    } else if (inHunk && !line.startsWith('-')) newLine += 1;
  }
  return undefined;
}
