import { errorMessage } from '@railhand/core-api';
import type { ExecResult } from '@railhand/core-api';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeGit } from '../platform/safe-git.ts';
import { locateInDiff, withoutRemovedLines } from './diff.ts';
import { scanBinaries } from './secrets-binary.ts';
import type { BinaryScan } from './secrets-binary.ts';
import type { CollectedDiff } from './diff.ts';
import { timeoutMs } from './tools.ts';
import type { ToolContext } from './tools.ts';
import type { CheckResult, Violation } from './types.ts';

/** Gitleaks exit code for "leaks found" (D-14). */
export const GITLEAKS_LEAK_EXIT = 3;

/** The result of the secret scan. */
export interface SecretScan {
  check: CheckResult;
  violations: Violation[];
}

interface ReportEntry {
  RuleID?: unknown;
  File?: unknown;
  StartLine?: unknown;
}

async function readReport(path: string): Promise<ReportEntry[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    return Array.isArray(parsed) ? (parsed as ReportEntry[]) : [];
  } catch {
    return [];
  }
}

function whereOf(entry: ReportEntry, diffText: string): { path?: string; line?: number } {
  const reported = typeof entry.File === 'string' && entry.File !== '' && entry.File !== 'stdin' ? entry.File : undefined;
  const startLine = typeof entry.StartLine === 'number' ? entry.StartLine : undefined;
  if (reported !== undefined) return { path: reported, ...(startLine === undefined ? {} : { line: startLine }) };
  return startLine === undefined ? {} : (locateInDiff(diffText, startLine) ?? {});
}

/** Turns the report into violations. It copies the rule, file and line only, never the secret or the matched text (AC-408.4). */
function leaksOf(entries: readonly ReportEntry[], diffText: string): Violation[] {
  return entries.map((entry) => {
    const rule = typeof entry.RuleID === 'string' ? entry.RuleID : 'unknown-rule';
    const { path, line } = whereOf(entry, diffText);
    const place = path === undefined ? 'a changed line' : `${path}${line === undefined ? '' : `:${String(line)}`}`;
    return { rule: 'secret', detail: `gitleaks rule ${rule} found a possible secret at ${place}`, ...(path === undefined ? {} : { path }), ...(line === undefined ? {} : { line }) };
  });
}

async function interpret(result: ExecResult, report: string, diffText: string, command: string): Promise<SecretScan> {
  const base = { id: 'secrets', command };
  if (result.timedOut || result.exitCode === -1) return { check: { ...base, status: 'ERROR', reason: 'gitleaks was stopped or timed out' }, violations: [] };
  if (result.exitCode === 0) return { check: { ...base, status: 'PASSED', reason: 'no secret found', exitCode: 0 }, violations: [] };
  if (result.exitCode !== GITLEAKS_LEAK_EXIT) {
    return { check: { ...base, status: 'ERROR', reason: `gitleaks failed with exit code ${String(result.exitCode)}`, exitCode: result.exitCode }, violations: [] };
  }
  const found = leaksOf(await readReport(report), diffText);
  const violations: Violation[] = found.length > 0 ? found : [{ rule: 'secret', detail: 'gitleaks found a possible secret (the report has no location)' }];
  return { check: { ...base, status: 'FAILED', reason: violations.map((entry) => entry.detail).join('. '), exitCode: GITLEAKS_LEAK_EXIT }, violations };
}

/** The `.gitleaks.toml` of the base commit, or `undefined` when the base has none. The file of the checkout is never used, because the agent can write it. */
async function baseConfig(ctx: ToolContext, mergeBase: string): Promise<string | undefined> {
  try {
    return await safeGit(['show', `${mergeBase}:.gitleaks.toml`], { cwd: ctx.checkout });
  } catch {
    return undefined;
  }
}

async function scanText(ctx: ToolContext, diff: CollectedDiff, program: string, folder: string, configFile: string | undefined): Promise<SecretScan> {
  const report = join(folder, 'report.json');
  // Without `--ignore-gitleaks-allow` a `gitleaks:allow` comment on a line hides its secret, and an agent can write such a comment.
  const args = ['stdin', '--exit-code', String(GITLEAKS_LEAK_EXIT), '--report-format', 'json', '--report-path', report, '--no-banner', '--redact', '--ignore-gitleaks-allow'];
  if (configFile !== undefined) args.push('--config', configFile);
  const command = `${program} ${args.slice(0, 1).join(' ')}`;
  const input = withoutRemovedLines(diff.text);
  try {
    const result = await ctx.exec(program, args, { cwd: folder, env: ctx.env, input, timeoutMs: timeoutMs(ctx.profile, 'gitleaks') });
    return await interpret(result, report, input, command);
  } catch (error) {
    return { check: { id: 'secrets', status: 'ERROR', reason: `cannot start ${program}: ${errorMessage(error)}`, command }, violations: [] };
  }
}

/** Joins the scan of the text and the scan of the binary files into one check (AC-408.7). */
function merge(text: SecretScan, binary: BinaryScan): SecretScan {
  if (text.check.status === 'ERROR') return text;
  const base = { id: 'secrets', command: text.check.command ?? 'gitleaks' };
  if (binary.status === 'ERROR') return { check: { ...base, status: 'ERROR', reason: binary.reason ?? 'gitleaks failed on the binary files' }, violations: text.violations };
  const violations = [...text.violations, ...binary.violations];
  if (text.check.status === 'FAILED' || binary.status === 'FAILED') {
    return { check: { ...base, status: 'FAILED', reason: violations.map((entry) => entry.detail).join('. '), exitCode: GITLEAKS_LEAK_EXIT }, violations };
  }
  if (binary.skipped.length > 0) {
    const names = binary.skipped.slice(0, 5).join(', ');
    return { check: { ...base, status: 'NOT_VERIFIED', reason: `binary files that were not scanned (too large or not readable): ${names}` }, violations: [] };
  }
  return text;
}

/**
 * Scans the diff with `gitleaks stdin` (D-14, AC-408.4) and the added or changed binary files with `gitleaks dir` (AC-408.7).
 * The text has no removed line, so a change that removes a secret passes (AC-408.12).
 * Exit 0 is clean, exit 3 means leaks, any other code or a program that cannot start is `ERROR`.
 * The rules come from the `.gitleaks.toml` of the base commit, never from the checkout. The program runs in a temp folder, so it reads no file of the checkout.
 * A `gitleaks:allow` comment in a file has no effect. The allowlist of that base config still works.
 * The config, the copies of the binary files and the report are in that folder, and it is deleted. The secret value is redacted and never copied to the result.
 */
export async function scanDiff(ctx: ToolContext, diff: CollectedDiff, program: string): Promise<SecretScan> {
  const folder = await mkdtemp(join(tmpdir(), 'railhand-gitleaks-'));
  try {
    const config = await baseConfig(ctx, diff.mergeBase);
    const configFile = config === undefined ? undefined : join(folder, 'gitleaks.toml');
    if (config !== undefined && configFile !== undefined) await writeFile(configFile, config);
    const text: SecretScan = diff.text.trim() === '' ? { check: { id: 'secrets', status: 'PASSED', reason: 'the diff is empty' }, violations: [] } : await scanText(ctx, diff, program, folder, configFile);
    if (text.check.status === 'ERROR') return text;
    return merge(text, await scanBinaries(ctx, diff.files, program, folder, configFile));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
