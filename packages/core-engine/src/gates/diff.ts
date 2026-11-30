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

function syntheticAdd(path: string, content: string): string {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const body = lines.map((line) => `+${line}`).join('\n');
  const quoted = quotePath(`b/${path}`);
  return `diff --git ${quotePath(`a/${path}`)} ${quoted}\nnew file mode 100644\n--- /dev/null\n+++ ${quoted}\n@@ -0,0 +1,${String(lines.length)} @@\n${body}\n`;
}

const MAX_UNTRACKED_BYTES = 1_000_000;

function binaryEntry(path: string): string {
  return `diff --git ${quotePath(`a/${path}`)} ${quotePath(`b/${path}`)}\nnew file mode 100644\nBinary files /dev/null and ${quotePath(`b/${path}`)} differ\n`;
}

/** What an untracked file adds. A link is shown by its target and never followed. Anything that is not a regular file is never opened (a FIFO would block). */
async function untrackedEntry(checkout: string, path: string): Promise<string> {
  const full = join(checkout, path);
  const info = await lstat(full).catch(() => undefined);
  if (info?.isSymbolicLink() === true) return syntheticAdd(path, await readlink(full).catch(() => '')).replace('new file mode 100644', 'new file mode 120000');
  if (info?.isFile() !== true || info.size > MAX_UNTRACKED_BYTES) return binaryEntry(path);
  const content = await readFile(full, 'utf8').catch(() => undefined);
  if (content === undefined || content.length > MAX_UNTRACKED_BYTES || content.includes('\0')) return binaryEntry(path);
  if (content.length > 0) return syntheticAdd(path, content);
  return `diff --git ${quotePath(`a/${path}`)} ${quotePath(`b/${path}`)}\nnew file mode 100644\n`;
}

async function untrackedDiff(checkout: string): Promise<string> {
  const out = await safeGit(['ls-files', '--others', '--exclude-standard', '-z'], { cwd: checkout });
  const parts: string[] = [];
  for (const path of out.split('\0').filter((entry) => entry !== '')) parts.push(await untrackedEntry(checkout, path));
  return parts.join('');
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
  const text = tracked + (await untrackedDiff(checkout));
  return { mergeBase, text, files: parseDiff(text) };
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
