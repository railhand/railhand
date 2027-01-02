import type { PartRecord, RunMode } from '@railhand/core-api';
import type { GateReport } from '../engine/services.ts';
import { gateProblemLines } from '../workflow/gate-problems.ts';
import { reportOptions } from './report-options.ts';

/** The facts of the report that a person reads when the Team Lead blocks a story (AC-705.1). */
export interface ReportFacts {
  storyKey: string;
  /** The title of the story, when the tracker gave one. */
  title?: string;
  partNumber?: number;
  step: string;
  state: string;
  /** The rule ID of the Team Lead. A block that the workflow makes (a limit of a loop) has none. */
  rule?: string;
  /** Why the work stopped. */
  reason: string;
  /** A short, masked log excerpt. */
  logExcerpt?: string;
  /** The last gate results of the part. The report names the gates that did not pass (AC-408.10). */
  gates?: readonly GateReport[];
  parts: readonly PartRecord[];
  pullRequestUrl?: string;
  /** The next step that the Team Lead proposes. A template text is used when it is missing. */
  proposal?: string;
  /** The mode of the run. The options of the report depend on it. */
  mode: RunMode;
  /** The module ID of the tracker (`modules.tracker`). */
  tracker?: string;
}

function doneOutside(facts: ReportFacts): string[] {
  const lines: string[] = [`- Questions, messages and comments of the orchestrator: on the issue ${facts.storyKey} in the tracker`];
  if (facts.pullRequestUrl !== undefined) lines.push(`- Pull request of the story: ${facts.pullRequestUrl}`);
  for (const part of facts.parts) {
    const links = [part.subTaskKey === undefined ? undefined : `sub-task ${part.subTaskKey}`, part.branch === undefined ? undefined : `branch ${part.branch}`, part.pr === undefined ? undefined : `pull request ${part.pr.url}`].filter((item) => item !== undefined);
    lines.push(`- Part ${String(part.number).padStart(2, '0')} ${part.title} (${part.state})${links.length === 0 ? '' : `: ${links.join(', ')}`}`);
  }
  return lines;
}

/**
 * Writes the report of a block from a template (AC-705.1). It is used when no advisor is set, when the advisor failed
 * and when a rule blocks without the advisor. It has the five parts: goal and step, what is done outside, why it stopped,
 * the proposed next step, and what the person can do.
 */
export function buildBlockReport(facts: ReportFacts): string {
  const part = facts.partNumber === undefined ? '' : ` (part ${String(facts.partNumber).padStart(2, '0')})`;
  const proposal = facts.proposal ?? 'Read the reason, fix the cause, then resume. The Team Lead does not know a safer step.';
  const excerpt = facts.logExcerpt === undefined || facts.logExcerpt === '' ? [] : ['', '```', facts.logExcerpt, '```'];
  return [
    `# ${facts.storyKey}${facts.title === undefined ? '' : `: ${facts.title}`} is blocked`,
    '',
    '## Goal and step',
    `The goal is to deliver ${facts.title ?? `the story ${facts.storyKey}`}. The work stopped at the step "${facts.step}"${part} in the state ${facts.state}.`,
    '',
    '## What is already done outside',
    ...doneOutside(facts),
    '',
    '## Why it stopped',
    `${facts.reason}${facts.rule === undefined ? '' : ` (rule ${facts.rule})`}`,
    ...gateProblemLines(facts.storyKey, facts.gates ?? []),
    ...excerpt,
    '',
    '## Proposed next step (a proposal, not an action)',
    proposal,
    '',
    '## What you can do',
    ...reportOptions(facts.storyKey, { mode: facts.mode, tracker: facts.tracker }),
  ].join('\n');
}
