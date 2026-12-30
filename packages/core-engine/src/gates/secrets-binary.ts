import { lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { isRegularFileInside } from '../platform/regular-file.ts';
import type { FileDiff } from './diff.ts';
import { timeoutMs } from './tools.ts';
import type { ToolContext } from './tools.ts';
import type { Violation } from './types.ts';

/** The largest file that gitleaks scans, in its megabytes of 1,000,000 bytes. */
const MAX_TARGET_MEGABYTES = 50;
/** A binary file over this size is not scanned (AC-408.7). It is the limit of gitleaks, which skips a larger file without a message. */
export const MAX_BINARY_BYTES = MAX_TARGET_MEGABYTES * 1_000_000;
const MIN_RUN = 8;
const NUL_CHECK_BYTES = 8000;

/** What `stageBinaries` did: the files that were copied, and the files that could not be scanned. */
export interface Staged {
  /** The repository paths of the copied files. The place in the list is the number of the copy. */
  staged: string[];
  /** Files that are not scanned by the rules (too large, a link). */
  skipped: string[];
  /** Files that should have been scanned, but could not be copied. */
  failed: string[];
}

/** The runs of printable characters of a buffer, one run on each line, like the program `strings` (AC-408.7). */
export function printableRuns(buffer: Buffer): string {
  const runs: string[] = [];
  let start = -1;
  for (let index = 0; index <= buffer.length; index += 1) {
    const byte = index < buffer.length ? (buffer[index] ?? 0) : 0;
    const printable = (byte >= 0x20 && byte <= 0x7e) || byte === 0x09;
    if (printable) {
      if (start < 0) start = index;
    } else if (start >= 0) {
      if (index - start >= MIN_RUN) runs.push(buffer.toString('latin1', start, index));
      start = -1;
    }
  }
  return `${runs.join('\n')}\n`;
}

async function hasNul(path: string): Promise<boolean> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(NUL_CHECK_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, NUL_CHECK_BYTES, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

type Candidate = Pick<FileDiff, 'path' | 'status' | 'binary'>;

/** Gives `skipped` for a link or a file that is too large, `false` for a text file, and `true` for a binary file. */
async function classify(checkout: string, file: Candidate, maxBytes: number): Promise<boolean | 'skipped'> {
  const full = join(checkout, file.path);
  if (!(await isRegularFileInside(checkout, full))) return file.binary ? 'skipped' : false;
  const info = await lstat(full).catch(() => undefined);
  if (!info?.isFile()) return file.binary ? 'skipped' : false;
  const binary = file.binary || (await hasNul(full).catch(() => false));
  if (!binary) return false;
  return info.size > maxBytes ? 'skipped' : true;
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '' && !rel.startsWith('..') && !rel.split(sep).includes('..');
}

/**
 * Copies one file as `raw/<number>/<file name>` and its text as `text/<number>.txt` (gitleaks skips files by their ending, for example `.bin`,
 * so the text copy ends with `.txt`). The names come from the number, not from the path, so two paths can never meet in one copy name (AC-408.7).
 */
async function copyInto(checkout: string, target: string, number: number, path: string): Promise<void> {
  const name = path.split('/').at(-1) ?? 'file';
  const raw = join(target, 'raw', String(number), name);
  const text = join(target, 'text', `${String(number)}.txt`);
  if (!inside(join(target, 'raw'), raw) || !inside(join(target, 'text'), text)) throw new Error(`unsafe path ${path}`);
  const content = await readFile(join(checkout, path));
  await mkdir(dirname(raw), { recursive: true });
  await mkdir(dirname(text), { recursive: true });
  await writeFile(raw, content);
  await writeFile(text, printableRuns(content));
}

/**
 * Copies each added or changed binary file of the diff into `<target>/raw/<number>/` and its printable text into `<target>/text/<number>.txt` (AC-408.7).
 * A deleted file is not copied. A link and a file over `maxBytes` are never copied, and are listed in `skipped`.
 * A file that cannot be copied (for example an unreadable one) is listed in `failed`.
 */
export async function stageBinaries(checkout: string, files: readonly Candidate[], target: string, maxBytes = MAX_BINARY_BYTES): Promise<Staged> {
  const result: Staged = { staged: [], skipped: [], failed: [] };
  for (const file of files) {
    if (file.status === 'deleted') continue;
    const kind = await classify(checkout, file, maxBytes);
    if (kind === false) continue;
    if (kind === 'skipped') {
      result.skipped.push(file.path);
      continue;
    }
    try {
      await copyInto(checkout, target, result.staged.length, file.path);
      result.staged.push(file.path);
    } catch {
      result.failed.push(file.path);
    }
  }
  return result;
}

/** The repository path of a report entry of `gitleaks dir`: the number in the copy name (`raw/<number>/...` or `text/<number>.txt`) gives the file. */
export function repoPathOf(root: string, reported: string, staged: readonly string[]): string | undefined {
  const rel = relative(root, reported);
  if (rel.startsWith('..')) return undefined;
  const parts = rel.split(sep);
  if (parts[0] !== 'raw' && parts[0] !== 'text') return undefined;
  const first = (parts[1] ?? '').split('!')[0] ?? '';
  const number = Number(first.endsWith('.txt') ? first.slice(0, -'.txt'.length) : first);
  return Number.isInteger(number) ? staged[number] : undefined;
}

/** The outcome of the scan of the binary files. */
export interface BinaryScan {
  /** `ERROR` when gitleaks could not run, `FAILED` when it found a leak, else `OK`. */
  status: 'OK' | 'FAILED' | 'ERROR';
  violations: Violation[];
  /** Files that were not scanned. */
  skipped: string[];
  reason?: string;
}

const LEAK_EXIT = 3;
const ARCHIVE_DEPTH = '3';

async function readReport(path: string): Promise<{ RuleID?: unknown; File?: unknown }[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    return Array.isArray(parsed) ? (parsed as { RuleID?: unknown; File?: unknown }[]) : [];
  } catch {
    return [];
  }
}

async function leaksOf(report: string, root: string, staged: readonly string[]): Promise<Violation[]> {
  const seen = new Set<string>();
  const out: Violation[] = [];
  for (const entry of await readReport(report)) {
    const rule = typeof entry.RuleID === 'string' ? entry.RuleID : 'unknown-rule';
    const path = typeof entry.File === 'string' ? repoPathOf(root, entry.File, staged) : undefined;
    const place = path ?? 'a binary file';
    const key = `${rule}@${place}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ rule: 'secret', detail: `gitleaks rule ${rule} found a possible secret in the binary file ${place}`, ...(path === undefined ? {} : { path }) });
  }
  return out;
}

/**
 * Scans the added and changed binary files with `gitleaks dir` (AC-408.7). The folder `<folder>/binary` holds the copies. The secret value is redacted
 * and never copied to the result. `configFile` is the config of the base commit, or `undefined` for the defaults.
 */
export async function scanBinaries(ctx: ToolContext, files: readonly FileDiff[], program: string, folder: string, configFile: string | undefined): Promise<BinaryScan> {
  const root = join(folder, 'binary');
  await mkdir(root, { recursive: true });
  const { staged, skipped, failed } = await stageBinaries(ctx.checkout, files, root);
  if (failed.length > 0) {
    const names = failed.slice(0, 5).join(', ');
    return { status: 'ERROR', violations: [], skipped, reason: `binary files could not be copied for the secret scan: ${names}` };
  }
  if (staged.length === 0) return { status: 'OK', violations: [], skipped };
  const report = join(folder, 'binary-report.json');
  const args = ['dir', root, '--exit-code', String(LEAK_EXIT), '--report-format', 'json', '--report-path', report, '--no-banner', '--redact', '--ignore-gitleaks-allow', '--max-archive-depth', ARCHIVE_DEPTH, '--max-target-megabytes', String(MAX_TARGET_MEGABYTES)];
  if (configFile !== undefined) args.push('--config', configFile);
  try {
    const result = await ctx.exec(program, args, { cwd: folder, env: ctx.env, timeoutMs: timeoutMs(ctx.profile, 'gitleaks') });
    if (result.timedOut || result.exitCode === -1) return { status: 'ERROR', violations: [], skipped, reason: 'gitleaks was stopped or timed out on the binary files' };
    if (result.exitCode === 0) return { status: 'OK', violations: [], skipped };
    if (result.exitCode !== LEAK_EXIT) return { status: 'ERROR', violations: [], skipped, reason: `gitleaks failed on the binary files with exit code ${String(result.exitCode)}` };
    const found = await leaksOf(report, root, staged);
    const violations: Violation[] = found.length > 0 ? found : [{ rule: 'secret', detail: 'gitleaks found a possible secret in a binary file (the report has no location)' }];
    return { status: 'FAILED', violations, skipped };
  } catch (error) {
    return { status: 'ERROR', violations: [], skipped, reason: `cannot start ${program}: ${error instanceof Error ? error.message : String(error)}` };
  }
}
