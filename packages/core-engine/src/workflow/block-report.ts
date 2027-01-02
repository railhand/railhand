import type { PartRecord } from '@railhand/core-api';
import type { GateReport } from '../engine/services.ts';
import { buildBlockReport } from '../lead/report.ts';
import type { StepContext } from './step-helpers.ts';

/**
 * The report of a block that the workflow makes, for example a loop that reached its limit (AC-705.1).
 * It has the same five parts as the report of the Team Lead: the goal and the step, what is done outside, why it stopped,
 * the proposed next step and what the person can do. The text is a pure function of the record, so a repeat gives the same text.
 */
export function workflowBlockReport(ctx: StepContext, reason: string, part?: PartRecord, gates: readonly GateReport[] = []): string {
  const { record } = ctx;
  const title = ctx.obs.issue?.title;
  return buildBlockReport({
    storyKey: record.key,
    ...(title === undefined ? {} : { title }),
    ...(part === undefined ? {} : { partNumber: part.number }),
    step: part?.state ?? record.state,
    state: part?.state ?? record.state,
    reason,
    gates,
    mode: ctx.cfg.mode,
    tracker: ctx.cfg.tracker,
    parts: record.parts,
    ...(record.pullRequestUrl === undefined ? {} : { pullRequestUrl: record.pullRequestUrl }),
    proposal: 'Read the reason, fix the cause (the story text, the spec or the code), then resume. A loop that reached its limit starts with new rounds after the resume.',
  });
}
