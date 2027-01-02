import { createReadStream } from 'node:fs';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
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
  /**
   * Set for a new file whose lines are not known: they are over the limit of all kept lines, or the file cannot be read. A check
   * that needs the lines cannot verify such a file (AC-408.8).
   */
  unread?: true;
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

/**
 * The diff text without its removed lines, for the secret scan (AC-408.12), so the removal of a secret is not a finding.
 * A hunk header also loses the text after the second `@@`, because git copies a line of the old file there.
 * The `\ No newline at end of file` notes go too. All other lines stay as they are, so a secret of many added lines stays whole.
 */
export function withoutRemovedLines(text: string): string {
  let inHunk = false;
  const kept: string[] = [];
  for (const line of text.split('\n')) {
    const hunk = HUNK.exec(line);
    if (hunk !== null) inHunk = true;
    else if (line.startsWith(HEADER_START)) inHunk = false;
    else if (inHunk && (line.startsWith('-') || line.startsWith('\\'))) continue;
    kept.push(hunk?.[0] ?? line);
  }
  return kept.join('\n');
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
/**
 * The limits for the lines that are kept of all large new files of one diff together. Without them a few logs or data files that
 * git does not ignore use all the memory. Above a limit the lines are only counted.
 */
const MAX_KEPT_BYTES = 50_000_000;
const MAX_KEPT_LINES = 100_000;

/**
 * Endings of binary formats. The gates do not read a new file with a NUL byte only when its name has such an ending, so a NUL byte
 * cannot hide a source or test file from them (AC-408.1). A tracked file always has its lines, because `git diff --text` gives them.
 */
const BINARY_NAME = /\.(?:7z|a|apk|avif|bin|bmp|br|bz2|class|dll|docx|dylib|ear|eot|exe|gif|gz|heic|icns|ico|jar|jks|jpe?g|mov|mp3|mp4|o|ogg|otf|p12|parquet|pdf|pfx|png|pptx|pyc|so|sqlite|tar|tgz|tiff?|ttf|war|wasm|wav|webm|webp|whl|woff2?|xlsx|xz|zip|zst)$/i;

function binaryEntry(path: string): string {
  return `diff --git ${quotePath(`a/${path}`)} ${quotePath(`b/${path}`)}\nnew file mode 100644\nBinary files /dev/null and ${quotePath(`b/${path}`)} differ\n`;
}

/** What is left of the limits for the kept lines. */
interface Budget {
  bytes: number;
  lines: number;
}

/** What a file adds that is not in the diff text. `added` is empty when the lines are not kept. */
interface LargeFile {
  added: DiffLine[];
  addedCount: number;
  unread?: true;
}

/**
 * Reads a large file in parts. It counts all lines and keeps them only while they fit into the budget, so the checks of the gates
 * see them, for example a skipped test (AC-408.3). A binary file (a NUL byte and a binary name) has no lines.
 */
async function readLargeFile(file: string, budget: Budget): Promise<LargeFile> {
  let parts: Buffer[] | undefined = [];
  let bytes = 0;
  let lineEnds = 0;
  let last: number | undefined;
  try {
    for await (const chunk of createReadStream(file)) {
      const part = chunk as Buffer;
      if (part.includes(0) && BINARY_NAME.test(file)) return { added: [], addedCount: 0 };
      for (let at = part.indexOf('\n'); at >= 0; at = part.indexOf('\n', at + 1)) lineEnds += 1;
      bytes += part.length;
      last = part.at(-1);
      if (bytes > budget.bytes || lineEnds > budget.lines) parts = undefined;
      parts?.push(part);
    }
  } catch {
    return { added: [], addedCount: 0, unread: true };
  }
  // A last line without a line end is a line too.
  const count = last === undefined || last === 0x0a ? lineEnds : lineEnds + 1;
  if (parts === undefined || count > budget.lines) return { added: [], addedCount: count, unread: true };
  budget.bytes -= bytes;
  budget.lines -= count;
  const added = linesOf(Buffer.concat(parts).toString('utf8')).map((text, index) => ({ line: index + 1, text: text.endsWith('\r') ? text.slice(0, -1) : text }));
  return { added, addedCount: count };
}

/** What one untracked file adds to the diff. `large` is set for a file that is not in the text. */
interface UntrackedEntry {
  text: string;
  large?: LargeFile;
}

/** What an untracked file adds. A link is shown by its target and never followed. Anything that is not a regular file is never opened (a FIFO would block). */
async function untrackedEntry(checkout: string, path: string, budget: Budget): Promise<UntrackedEntry> {
  const full = join(checkout, path);
  const info = await lstat(full).catch(() => undefined);
  if (info?.isSymbolicLink() === true) return { text: syntheticAdd(path, await readlink(full).catch(() => '')).replace('new file mode 100644', 'new file mode 120000') };
  if (info?.isFile() !== true) return { text: binaryEntry(path) };
  // The entry is "binary" in the text, so the text stays small, and the secret scan reads the file from disk.
  if (info.size > MAX_UNTRACKED_BYTES) return { text: binaryEntry(path), large: await readLargeFile(full, budget) };
  const content = await readFile(full, 'utf8').catch(() => undefined);
  // A file that cannot be read, or that grew just now, must not look like a file without lines.
  if (content === undefined || content.length > MAX_UNTRACKED_BYTES) return { text: binaryEntry(path), large: { added: [], addedCount: 0, unread: true } };
  if (content.includes('\0') && BINARY_NAME.test(path)) return { text: binaryEntry(path) };
  if (content.length > 0) return { text: syntheticAdd(path, content) };
  return { text: `diff --git ${quotePath(`a/${path}`)} ${quotePath(`b/${path}`)}\nnew file mode 100644\n` };
}

/** The diff of the untracked files. `large` has what each file adds that is not in the text. */
async function untrackedDiff(checkout: string): Promise<{ text: string; large: Map<string, LargeFile> }> {
  const out = await safeGit(['ls-files', '--others', '--exclude-standard', '-z'], { cwd: checkout });
  const parts: string[] = [];
  const large = new Map<string, LargeFile>();
  const budget: Budget = { bytes: MAX_KEPT_BYTES, lines: MAX_KEPT_LINES };
  for (const path of out.split('\0').filter((entry) => entry !== '')) {
    const entry = await untrackedEntry(checkout, path, budget);
    parts.push(entry.text);
    if (entry.large !== undefined) large.set(path, entry.large);
  }
  return { text: parts.join(''), large };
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
  // A large untracked file has no lines in the text, but the gates read and count its lines (AC-408.1, AC-408.8).
  const added = parseDiff(untracked.text).map((file) => ({ ...file, ...untracked.large.get(file.path) }));
  return { mergeBase, text: tracked + untracked.text, files: [...parseDiff(tracked), ...added] };
}

/**
 * Where a line of a diff text without removed lines (`withoutRemovedLines`) is in the repository. `target` is 1-based, as a tool
 * reports it for standard input. Gives `undefined` for a header line.
 */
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
      return path === undefined ? undefined : { path, line: newLine };
    } else if (inHunk) newLine += 1;
  }
  return undefined;
}
