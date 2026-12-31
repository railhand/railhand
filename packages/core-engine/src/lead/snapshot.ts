import { createHash } from 'node:crypto';
import type { Finding, LastFailure, StoryRecord } from '@railhand/core-api';
import type { GateReport } from '../engine/services.ts';
import type { RunLogEvent } from '../log/run-log.ts';
import { planProblemFailure, planProblemMarker } from '../workflow/plan-problem.ts';
import { blocking } from '../workflow/step-helpers.ts';
import type { GatesDone, Outcome, ReviewGatesDone } from '../workflow/types.ts';
import { unitFamily } from './failures.ts';
import { openRecordRefs } from './records.ts';
import type { Failure, FixLoop, LeadStory } from './types.ts';

/** The fingerprint of a finding: the first 16 hex characters of SHA-256 over rule ID, path and the quote with collapsed spaces (AC-320.6). */
export function findingFingerprint(finding: Pick<Finding, 'ruleId' | 'quote' | 'location'>): string {
  const quote = finding.quote.replaceAll(/\s+/g, ' ').trim();
  return createHash('sha256').update(`${finding.ruleId}\n${finding.location?.path ?? ''}\n${quote}`).digest('hex').slice(0, 16);
}

/**
 * The findings of a report that a fix round has to remove. A finding of a plugin review check never fails a gate and never
 * changes what comes next (AC-607.2), so a finding that stays must not make the loop look stuck.
 */
function coreFindings(report: GateReport): Finding[] {
  if (report.reviews === undefined) return report.findings;
  return [...(report.scriptFindings ?? []), ...report.reviews.filter((review) => review.origin === 'core').flatMap((review) => review.findings)];
}

/** One measure of a fix loop: failed gates plus `CRITICAL` and `HIGH` findings of the core, and the fingerprints of those findings. */
function measure(outcome: GatesDone): { count: number; fingerprints: string[] } {
  const findings = blocking(outcome.results.flatMap(coreFindings));
  const failed = outcome.results.filter((report) => report.status === 'FAILED').length;
  return { count: failed + findings.length, fingerprints: findings.map((finding) => findingFingerprint(finding)) };
}

/**
 * Builds the fix loops of a story from its gate outcomes (AC-703.3). Each loop is the list of measures of one stage of one part
 * (or of the story): the fix stage, the pre-pr stage and Gate 6 are separate loops. A gate run with no problem ends the loop, so a
 * later problem starts a new loop. Outcomes from before the last `resume` are not counted, so a resumed story starts a new loop.
 * `partSince` has the time of the last `resume` of each part. A resumed part does not change the history of the story.
 */
export function loopsOf(outcomes: readonly Outcome[], since?: string, partSince?: ReadonlyMap<number, string>): FixLoop[] {
  const loops = new Map<string, FixLoop>();
  for (const outcome of outcomes) {
    if (outcome.step !== 'gates' || !outcome.ok) continue;
    if (since !== undefined && outcome.finishedAt <= since) continue;
    const resumed = outcome.partNumber === undefined ? undefined : partSince?.get(outcome.partNumber);
    if (resumed !== undefined && outcome.finishedAt <= resumed) continue;
    const key = `${String(outcome.partNumber ?? 'story')}:${outcome.promptId}`;
    const { count, fingerprints } = measure(outcome);
    if (count === 0) {
      loops.delete(key);
      continue;
    }
    const loop = loops.get(key) ?? { ...(outcome.partNumber === undefined ? {} : { partNumber: outcome.partNumber }), stage: outcome.promptId, counts: [], fingerprints: [], open: true };
    loop.counts.push(count);
    loop.fingerprints.push(fingerprints);
    loops.set(key, loop);
  }
  return [...loops.values()];
}

/** The time of the last `resume` of each part, from the `part-state` events of the run log. */
export function partResumes(events: readonly RunLogEvent[]): Map<number, string> {
  const times = new Map<number, string>();
  for (const event of events) {
    if (event.kind === 'part-state' && event.reason === 'resume' && typeof event.part === 'number' && typeof event.time === 'string') times.set(event.part, event.time);
  }
  return times;
}

/**
 * The last failure of each unit family, from the `lead-decision` events of the run log (AC-704.5). The record keeps only the last failure
 * of the whole story, so a failure of another part would hide the one of this part. The events keep the fingerprint of every decided failure.
 */
export function lastFailuresOf(events: readonly RunLogEvent[]): Record<string, LastFailure> {
  const last: Record<string, LastFailure> = {};
  for (const event of events) {
    const { unit, step, failureKind, fingerprint, failureTime } = event as Record<string, unknown>;
    if (event.kind !== 'lead-decision' || typeof unit !== 'string' || typeof step !== 'string' || typeof failureKind !== 'string' || typeof fingerprint !== 'string') continue;
    last[unitFamily(unit)] = { unit, step, kind: failureKind as LastFailure['kind'], fingerprint, time: typeof failureTime === 'string' ? failureTime : '' };
  }
  return last;
}

/** The time of the last `resume` of the story, or `undefined`. */
export function lastResume(record: StoryRecord): string | undefined {
  return record.history.filter((entry) => entry.from === 'BLOCKED').at(-1)?.time;
}

/** The plan problem of a pending outcome that the workflow reported already (AC-310.3). The `FailureSink` has it only for one tick. */
function planProblemOf(record: StoryRecord, outcome: Outcome): Failure | undefined {
  if (outcome.step !== 'unit' || !outcome.ok || outcome.partNumber === undefined) return undefined;
  const { partNumber } = outcome;
  if (!record.handled.commentIds.includes(planProblemMarker(record.key, partNumber, outcome.id))) return undefined;
  const state = record.parts.find((part) => part.number === partNumber)?.state ?? record.state;
  return planProblemFailure(outcome, { storyKey: record.key, partNumber, state, time: outcome.finishedAt });
}

/** The prompts of the plugin review checks of the newest review request (FR-607). */
function pluginChecks(outcomes: readonly Outcome[]): Set<string> {
  const planned = outcomes.filter((outcome): outcome is ReviewGatesDone => outcome.step === 'review-gates').at(-1)?.planned ?? [];
  return new Set(planned.filter((entry) => entry.origin === 'plugin').map((entry) => entry.promptId));
}

function failuresOf(record: StoryRecord, pending: readonly Outcome[], extra: readonly Failure[]): Failure[] {
  const failures: Failure[] = [];
  for (const outcome of pending) {
    const failure = outcome.ok ? planProblemOf(record, outcome) : outcome.failure;
    if (failure !== undefined) failures.push(failure);
  }
  for (const failure of extra) {
    if (!failures.some((known) => known.unitId === failure.unitId)) failures.push(failure);
  }
  return failures;
}

/** What `leadStoryOf` reads besides the record. */
export interface LeadStoryInput {
  /** All outcomes of the story. */
  outcomes: readonly Outcome[];
  /** The outcomes that the story has not used yet (`pendingOutcomes`). */
  pending: readonly Outcome[];
  /** Failures from the `FailureSink` that have no outcome, for example a failed action. */
  extraFailures?: readonly Failure[];
  /** The events of the story run log, to find the failure records that are still open. */
  events?: readonly RunLogEvent[];
}

/** Makes the Team Lead view of one story from its record, its outcomes and its run log. */
export function leadStoryOf(record: StoryRecord, input: LeadStoryInput): LeadStory {
  const plugins = pluginChecks(input.outcomes);
  const fixRounds: Record<string, number> = { story: record.counters.specFixRounds };
  const replans: Record<string, number> = {};
  const blockedParts: number[] = [];
  for (const part of record.parts) {
    fixRounds[String(part.number)] = Math.max(part.counters.gateRounds, part.counters.ciRounds, part.counters.rebaseRounds);
    replans[String(part.number)] = part.counters.replans;
    if (part.state === 'BLOCKED' || part.state === 'CANCELLED' || part.removed === true) blockedParts.push(part.number);
  }
  return {
    key: record.key,
    state: record.state,
    priority: record.priority,
    costUsd: record.costUsd ?? 0,
    counters: record.counters,
    due: record.due,
    decisions: record.decisions,
    ...(record.lastFailure === undefined ? {} : { lastFailure: record.lastFailure }),
    lastFailures: lastFailuresOf(input.events ?? []),
    markers: record.handled.commentIds,
    blockedParts,
    fixRounds,
    replans,
    // A failed plugin review check only adds a finding to the review and never changes what comes next (AC-607.2).
    failures: failuresOf(record, input.pending, input.extraFailures ?? []).filter((failure) => failure.partNumber !== undefined || !plugins.has(failure.step)),
    loops: loopsOf(input.outcomes, lastResume(record), partResumes(input.events ?? [])),
    openRecords: openRecordRefs(input.events ?? []),
    succeeded: input.outcomes.filter((outcome) => outcome.ok).map((outcome) => ({ family: unitFamily(outcome.id), time: outcome.finishedAt })),
  };
}
