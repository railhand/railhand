import type { AgentUsage, Finding } from '@railhand/core-api';
import { formatRunStats } from '../log/run-stats.ts';
import type { StoryRunStats } from '../log/run-stats.ts';
import { formatUsage } from '../log/usage.ts';
import type { GateResult } from './types.ts';

/** Extra input of the gate report. */
export interface ReportOptions {
  /** Test groups of `skipTests`. They are listed as "not run" (AC-404.3). */
  skipTests?: readonly string[];
  /** Warnings such as missing or old best-practices files. */
  warnings?: readonly string[];
  /** Whole lines for the list of tests that did not run, for example `tests: not run (build-only)` (AC-312.7). */
  notRunLines?: readonly string[];
  /** The tokens of the agent runs of the story. The report has one line for them only when this is set (AC-412.2). */
  usage?: AgentUsage;
  /** The agent run counts of the story. The report has one line for them only when this is set (AC-412.3). */
  runStats?: StoryRunStats;
}

function cell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function duration(ms: number): string {
  return ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function row(result: GateResult): string {
  const command = result.command === '' ? '-' : `\`${cell(result.command)}\``;
  return `| ${String(result.gate)} ${cell(result.name)} | ${result.status} | ${command} | ${duration(result.durationMs)} | ${cell(result.reason)} |`;
}

function findingLine(finding: Finding): string {
  const place = finding.location === undefined ? '' : ` (${finding.location.path}${finding.location.line === undefined ? '' : `:${String(finding.location.line)}`})`;
  return `- [${finding.severity}] ${finding.ruleId}${place}: ${cell(finding.text)}`;
}

/** The findings of the reviews with the given IDs, from Gate 1 and Gate 6. Gate 1 script findings count as spec findings. */
export function findingsOf(results: readonly GateResult[], ids: readonly string[], origin?: 'core' | 'plugin'): Finding[] {
  const fromReviews = results.flatMap((result) => (result.reviews ?? []).filter((review) => (ids.length === 0 || ids.includes(review.id)) && (origin === undefined || review.origin === origin)).flatMap((review) => review.findings));
  return fromReviews;
}

function section(title: string, lines: readonly string[], empty: string): string[] {
  return ['', `## ${title}`, '', ...(lines.length === 0 ? [empty] : lines)];
}

function notVerifiedWarning(results: readonly GateResult[]): string[] {
  const open = results.flatMap((result) => result.checks.filter((check) => check.status === 'NOT_VERIFIED').map((check) => `Gate ${String(result.gate)} ${check.id}`));
  const whole = results.filter((result) => result.checks.length === 0 && result.status === 'NOT_VERIFIED').map((result) => `Gate ${String(result.gate)}`);
  const all = [...open, ...whole];
  return all.length === 0 ? [] : [`${String(all.length)} checks are NOT_VERIFIED: ${all.join(', ')}`];
}

/**
 * The gate report as Markdown (FR-412): one row per gate, the spec findings and the standards findings in separate lists,
 * the tests that did not run, and warnings. `MEDIUM` and `LOW` findings are in the lists too (AC-409.4).
 */
export function renderGateReport(results: readonly GateResult[], options: ReportOptions = {}): string {
  const spec = [...results.flatMap((result) => result.scriptFindings ?? []), ...findingsOf(results, ['review-spec', 'review-code-spec'])];
  const standards = findingsOf(results, ['review-code-standards']);
  const plugin = findingsOf(results, [], 'plugin');
  const skipped = [...(options.skipTests ?? []), ...results.flatMap((result) => result.notRun ?? [])];
  const notRun = [...(options.notRunLines ?? []).map((line) => `- ${line}`), ...[...new Set(skipped)].map((name) => `- ${name}: not run`)];
  const warnings = [...notVerifiedWarning(results), ...(options.warnings ?? [])].map((text) => `- ${text}`);
  return [
    '# Gate report',
    '',
    '| Gate | Status | Command | Duration | Reason |',
    '|---|---|---|---|---|',
    ...results.map(row),
    ...section('Spec findings', spec.map(findingLine), 'No spec findings.'),
    ...section('Standards findings', standards.map(findingLine), 'No standards findings.'),
    ...(plugin.length === 0 ? [] : section('Findings of review checks', plugin.map(findingLine), '')),
    ...section('Tests not run', notRun, 'All test groups ran.'),
    ...section('Warnings', warnings, 'No warnings.'),
    ...(options.usage === undefined ? [] : ['', `Agent tokens of the story: ${formatUsage(options.usage)}.`]),
    ...(options.runStats === undefined ? [] : ['', `Agent runs of the story: ${formatRunStats(options.runStats)}.`]),
    '',
  ].join('\n');
}

/** The table of gate results only. It goes to the review runs as the file with the results of Gates 2 to 5 (AC-409.3). */
export function renderResultsTable(results: readonly GateResult[]): string {
  return ['| Gate | Status | Command | Duration | Reason |', '|---|---|---|---|---|', ...results.map(row), ''].join('\n');
}
