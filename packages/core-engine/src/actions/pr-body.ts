import type { AgentUsage } from '@railhand/core-api';
import type { GateReport } from '../engine/services.ts';
import { renderGateReport } from '../gates/report.ts';
import type { GateResult } from '../gates/types.ts';
import type { StoryRunStats } from '../log/run-stats.ts';
import type { Autonomy } from '../workflow/part-types.ts';
import { safePrLink } from './pr-links.ts';

/** One link of the pull request body. */
export interface BodyLink {
  label: string;
  url: string;
  /** The safe text that is printed when `url` is not a public `http` or `https` URL. */
  fallback: string;
}

/** What goes into the report part of a pull request (AC-312.3, AC-312.7, AC-313.4, AC-313.5). */
export interface ReportInput {
  autonomy: Autonomy;
  /** The latest result of each gate. */
  reports: readonly GateReport[];
  /** Lines such as "Bot review skipped" or a check that has not started. */
  warnings: readonly string[];
  /** The unresolved bot comments that stay open. */
  openComments: readonly string[];
  /** The tokens of the story from its run log. Without it the report has no tokens line (AC-412.2). */
  usage?: AgentUsage;
  /** The agent run counts of the story from its run log. Without it the report has no runs line (AC-412.3). */
  runStats?: StoryRunStats;
}

/** What goes into the body of a pull request. */
export interface BodyInput extends ReportInput {
  /** The text that `write-pr-description` made. */
  description: string;
  /** Links to the sub-task, the story, the spec part and the pull requests of the blocking parts. */
  links: readonly BodyLink[];
}

const GATE_NAMES: Record<number, string> = { 0: 'Definition of Ready', 1: 'Story spec', 2: 'Static analysis', 3: 'Build and tests', 4: 'Architecture', 5: 'Safety', 6: 'AI code review' };

/** The gate result that `renderGateReport` reads, made from the saved report of the gate. */
function resultOf(report: GateReport): GateResult {
  return {
    gate: report.gate,
    name: report.name ?? GATE_NAMES[report.gate] ?? '',
    status: report.status,
    command: report.command,
    ...(report.exitCode === undefined ? {} : { exitCode: report.exitCode }),
    durationMs: report.durationMs,
    excerpt: report.excerpt,
    reason: report.reason,
    checks: report.checks ?? [],
    ...(report.notRun === undefined ? {} : { notRun: report.notRun }),
    // A report without the review runs (an old file) keeps all its findings as one list of standards findings.
    reviews: report.reviews ?? (report.findings.length === 0 ? [] : [{ id: 'review-code-standards', origin: 'core', findings: report.findings, dropped: 0, costUsd: 0 }]),
    ...(report.scriptFindings === undefined ? {} : { scriptFindings: report.scriptFindings }),
  };
}

/**
 * The gate report as Markdown (FR-412, AC-412.1): `renderGateReport` of the gates, with the lines that belong to the autonomy
 * of the profile (AC-312.7).
 */
export function renderReport(input: ReportInput): string {
  const results = [...input.reports].sort((a, b) => a.gate - b.gate).map(resultOf);
  const warnings = [...input.warnings, ...(input.autonomy === 'unverified' ? ['The profile says autonomy is unverified. A person must check the work.'] : [])];
  return renderGateReport(results, {
    warnings,
    notRunLines: input.autonomy === 'build-only' ? ['tests: not run (build-only)'] : [],
    ...(input.usage === undefined ? {} : { usage: input.usage }),
    ...(input.runStats === undefined ? {} : { runStats: input.runStats }),
  });
}

/**
 * The body of a pull request (AC-312.3): the description of the agent, the links, the gate report, and the bot comments that stay open.
 * It has no mark of a tool.
 */
export function composePrBody(input: BodyInput): string {
  const links = input.links.map((link) => `- ${link.label}: ${safePrLink(link.url, link.fallback)}`);
  const open = input.openComments.map((line) => `- ${line}`);
  return [
    input.description.trimEnd(),
    '',
    '## Links',
    '',
    ...(links.length === 0 ? ['No links.'] : links),
    '',
    renderReport(input).replace('# Gate report', '## Gate report'),
    ...(open.length === 0 ? [] : ['', '## Open comments of the bot', '', ...open, '']),
  ].join('\n');
}

/** The labels of a pull request: `not-verified` for `unverified` and `build-only`, `ai-needs-human` for a change in a review area (AC-312.6, AC-312.7). */
export function labelsOf(autonomy: Autonomy, touchesReviewArea: boolean): string[] {
  return [...(autonomy === 'full' ? [] : ['not-verified']), ...(touchesReviewArea ? ['ai-needs-human'] : [])];
}
