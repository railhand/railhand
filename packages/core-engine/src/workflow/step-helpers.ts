import { SEVERITIES } from '@railhand/core-api';
import type { Finding, NotificationKind, Question, QuestionRound, Severity, StoryRecord, StoryState, TrackerUser } from '@railhand/core-api';
import type { Action, NotifyInput, RecordLimitAction, SetStateAction } from './actions.ts';
import { workflowBlockReport } from './block-report.ts';
import { marker, nextRoundNumber, reminderUnit, roundMarker } from './ids.ts';
import type { Observation, Outcome, WorkflowConfig } from './types.ts';
import { addWorkingDays } from './working-days.ts';

/** What every rule gets: the record, the observation, the settings and the time. */
export interface StepContext {
  record: StoryRecord;
  obs: Observation;
  cfg: WorkflowConfig;
  now: Date;
}

/** The IDs of all outcomes of the story itself that it has not used yet. The outcomes of a part belong to the part. */
export function pendingIds(obs: Observation): string[] {
  return obs.outcomes.filter((outcome) => outcome.partNumber === undefined).map((outcome) => outcome.id);
}

/** The newest outcome of the story itself that is not used yet. */
export function lastOutcome(obs: Observation): Outcome | undefined {
  return obs.outcomes.filter((outcome) => outcome.partNumber === undefined).at(-1);
}

/**
 * The people who must know: the reporter and the assignee of the issue.
 * When the tracker names no one, the owner is used (with `markdown` the owner is the only person).
 */
export function people(ctx: StepContext): TrackerUser[] {
  const found = [ctx.obs.issue?.reporter, ctx.obs.issue?.assignee].filter((user): user is TrackerUser => user !== undefined);
  const unique = found.filter((user, index) => found.findIndex((other) => other.id === user.id) === index);
  return unique.length > 0 ? unique : [{ id: ctx.record.owner, name: ctx.record.owner }];
}

/** The owner of the story as a tracker user. A notice "to the owner" (AC-314.1, AC-315.3) goes to this person only. */
export function ownerOf(ctx: StepContext): TrackerUser {
  const known = [ctx.obs.issue?.reporter, ctx.obs.issue?.assignee].find((user) => user !== undefined && (user.id === ctx.record.owner || user.name === ctx.record.owner));
  return known ?? { id: ctx.record.owner, name: ctx.record.owner };
}

/** A notification action with an idempotency key. With `ownerOnly` the notice goes to the owner, otherwise to the reporter and the assignee. */
export function notify(ctx: StepContext, kind: NotificationKind, key: string, input: Pick<NotifyInput, 'title' | 'action'> & Partial<Pick<NotifyInput, 'part' | 'report' | 'whereRef' | 'where'>> & { ownerOnly?: boolean }): Action {
  const notification: NotifyInput = {
    kind,
    storyKey: ctx.record.key,
    ...(input.part === undefined ? {} : { part: input.part }),
    title: input.title,
    action: input.action,
    ...(input.where === undefined ? { whereRef: input.whereRef ?? 'story' } : { where: input.where }),
    ...(input.report === undefined ? {} : { report: input.report }),
    recipients: input.ownerOnly === true ? [ownerOf(ctx)] : people(ctx),
  };
  return { kind: 'notify', storyKey: ctx.record.key, notification, idempotencyKey: key };
}

/** A state change. The idempotency key is new for each step of the history. */
export function setState(ctx: StepContext, to: StoryState, reason: string, extra: Partial<Pick<SetStateAction, 'stateBefore' | 'handle' | 'patch'>> = {}): SetStateAction {
  const { record } = ctx;
  return { kind: 'set-state', storyKey: record.key, to, reason, idempotencyKey: marker(record.key, `state-${to.toLowerCase()}`, record.history.length), ...extra };
}

/** What a block at a round limit says about its loop. */
export type RoundLimit = Pick<RecordLimitAction, 'partNumber' | 'step' | 'rounds' | 'limit' | 'reason'>;

/**
 * The two writes that only a block at a round limit has: the `limit` failure record (AC-702.13) and the report as a message in
 * the tracker (AC-702.12). `key` is the key of the block. The caller puts the record first, because it is a local write: a
 * tracker that is down cannot lose it.
 */
export function limitWrites(ctx: StepContext, key: string, report: string, limit: RoundLimit): { record: Action; message: Action } {
  const storyKey = ctx.record.key;
  const messageKey = `${key}:message`;
  return {
    record: { kind: 'record-limit', storyKey, ...limit, report, idempotencyKey: `${key}:record` },
    message: { kind: 'post-message', storyKey, message: { marker: messageKey, body: report, mentions: people(ctx) }, idempotencyKey: messageKey },
  };
}

/** The notification and the state change of a block of the story, with the key and the report that the notification uses. */
function blockOfStory(ctx: StepContext, reason: string): { key: string; report: string; notice: Action; state: Action } {
  const { record } = ctx;
  const key = marker(record.key, 'blocked', record.history.length);
  const report = workflowBlockReport(ctx, reason);
  const text = { title: `${record.key} is blocked`, action: 'Read the report, then resume or cancel the story', report };
  return { key, report, notice: notify(ctx, 'blocked', key, text), state: setState(ctx, 'BLOCKED', reason, { stateBefore: record.state, handle: pendingIds(ctx.obs) }) };
}

/** Stops the story: a notification, then `BLOCKED` with the state before (AC-304.3). A loop at its limit uses `blockAtRoundLimit`. */
export function block(ctx: StepContext, reason: string): Action[] {
  const { notice, state } = blockOfStory(ctx, reason);
  return [notice, state];
}

/** Like `block`, for a loop of the story that used all its rounds: with a `limit` record and a tracker message (AC-702.12). */
export function blockAtRoundLimit(ctx: StepContext, rounds: number, limit: number, reason: string): Action[] {
  const { key, report, notice, state } = blockOfStory(ctx, reason);
  const writes = limitWrites(ctx, key, report, { step: ctx.record.state, rounds, limit, reason });
  return [writes.record, notice, writes.message, state];
}

/** What a round asks and which outcomes it uses. The marker of the round is added to the used IDs by `askRound`. */
export interface RoundRequest {
  kind: 'questions' | 'approval';
  questions: Question[];
  /** The IDs that are marked as used when the story waits. */
  handle: string[];
  /** The state that the story returns to after the answers. Default: the state of the story now. */
  returnTo?: StoryState;
}

/**
 * Posts one round of questions, schedules the reminder, notifies the people and sets `NEEDS_REFINEMENT` (AC-304.1).
 * A question round over the limit of `limits.maxRefinementRounds` blocks the story (AC-304.3). Approval rounds are not counted.
 */
export function askRound(ctx: StepContext, request: RoundRequest): Action[] {
  const { record, cfg, now } = ctx;
  if (request.kind === 'questions' && record.counters.refinementRounds >= cfg.limits.maxRefinementRounds) {
    const { refinementRounds } = record.counters;
    return blockAtRoundLimit(ctx, refinementRounds, cfg.limits.maxRefinementRounds, `The story has had ${String(refinementRounds)} question rounds and new questions came. Limit: ${String(cfg.limits.maxRefinementRounds)}.`);
  }
  const number = nextRoundNumber(record);
  const roundId = roundMarker(record.key, request.kind, number);
  const mentions = people(ctx);
  const round: QuestionRound = { round: number, marker: roundId, questions: request.questions, mentions };
  const due = addWorkingDays(now, cfg.reminderWorkingDays).toISOString();
  const text = { title: `Questions for ${record.key}`, action: 'Answer the questions' };
  return [
    { kind: 'post-questions', storyKey: record.key, round, roundKind: request.kind, idempotencyKey: roundId },
    { kind: 'schedule', storyKey: record.key, unit: reminderUnit(record.key, number), time: due },
    notify(ctx, 'questions', marker(record.key, 'notify-questions', number), text),
    setState(ctx, 'NEEDS_REFINEMENT', `${request.kind} round ${String(number)}`, { stateBefore: request.returnTo ?? record.state, handle: [...request.handle, roundId] }),
  ];
}

/** Findings that stop a step: `CRITICAL` or `HIGH` (AC-309.3). */
export function blocking(findings: readonly Finding[]): Finding[] {
  return findings.filter((finding) => finding.severity === 'CRITICAL' || finding.severity === 'HIGH');
}

/** `2 HIGH, 3 MEDIUM`, or `No problems found` (AC-320.7). */
export function renderCounts(counts: Record<Severity, number>): string {
  const parts = SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => `${String(counts[severity])} ${severity}`);
  return parts.length === 0 ? 'No problems found' : parts.join(', ');
}
