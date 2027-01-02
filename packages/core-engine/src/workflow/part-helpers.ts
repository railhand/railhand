import { createHash } from 'node:crypto';
import { PartStateSchema } from '@railhand/core-api';
import type { PartRecord, PartState, SpecPart, StoryRecord } from '@railhand/core-api';
import type { GateReport } from '../engine/services.ts';
import type { Action, RunUnitAction, SetPartStateAction } from './actions.ts';
import { isHandled, marker, partMarker, partUnitId, roundKey, subTaskKeyOf } from './ids.ts';
import type { Delivery, PartObservation } from './part-types.ts';
import { workflowBlockReport } from './block-report.ts';
import { blockAction, changedOutsidePlan } from './gate-problems.ts';
import { effectiveState } from './part-state.ts';
import { limitWrites, notify } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';
import type { Outcome } from './types.ts';

/**
 * What differs between the part of a normal story and the part of a `pr-fix` story (FR-321). `partContext` chooses it once from the kind
 * of the story, so a rule reads the capability that it needs and not the kind.
 */
export interface PartPolicy {
  /** The part makes its pull request and may change its title, body and reviewers (AC-312.2, AC-321.5). */
  ownsPullRequest: boolean;
  /** Gate 6 reviews the work against a spec part (AC-321.5). */
  reviewsSpec: boolean;
  /** The part answers the open threads of every author and never asks the bot for a review (AC-321.3). */
  answersEveryThread: boolean;
  /** The type of the commit (AC-312.1). */
  commitType: 'feat' | 'fix';
}

const PR_FIX_POLICY: PartPolicy = { ownsPullRequest: false, reviewsSpec: false, answersEveryThread: true, commitType: 'fix' };

/** The policy of the parts of a story. */
export function partPolicy(kind: StoryRecord['kind']): PartPolicy {
  return kind === 'pr-fix' ? PR_FIX_POLICY : { ownsPullRequest: true, reviewsSpec: true, answersEveryThread: false, commitType: kind === 'feature' ? 'feat' : 'fix' };
}

/** What every rule of a part gets: the story context, the part, its facts and its pending outcomes. */
export interface PartContext extends StepContext {
  part: PartRecord;
  policy: PartPolicy;
  po: PartObservation;
  /** The outcomes of this part that the story has not used yet, oldest first. */
  outcomes: Outcome[];
  /** The spec part, when the spec is known. */
  specPart: SpecPart | undefined;
}

/** Makes the context of one part. */
export function partContext(ctx: StepContext, part: PartRecord): PartContext {
  const po: PartObservation = ctx.obs.parts?.[part.number] ?? { number: part.number };
  const outcomes = ctx.obs.outcomes.filter((outcome) => outcome.partNumber === part.number);
  return { ...ctx, part, policy: partPolicy(ctx.record.kind), po, outcomes, specPart: ctx.obs.spec?.parts.find((entry) => entry.number === part.number) };
}

/** True for a story of the kind `pr-fix` (FR-321). A rule of a part reads `PartPolicy` instead. */
export function isPrFix(pc: Pick<StepContext, 'record'>): boolean {
  return pc.record.kind === 'pr-fix';
}

/** The newest pending outcome of the part. */
export function lastOf(pc: PartContext): Outcome | undefined {
  return pc.outcomes.at(-1);
}

/** The IDs of the pending outcomes of the part. */
export function pendingPartIds(pc: PartContext): string[] {
  return pc.outcomes.map((outcome) => outcome.id);
}

/** The saved facts about the delivery. */
export function deliveryOf(pc: PartContext): Delivery {
  return pc.po.delivery ?? {};
}

/** The number of the next round of a prompt of this part. */
export function nextRound(pc: PartContext, promptId: string): number {
  return (pc.obs.rounds[roundKey(promptId, pc.part.number)] ?? 0) + 1;
}

/** The sub-task key, or the story key with the part number when the sub-task is not known. */
export function subTaskOf(pc: PartContext): string {
  return subTaskKeyOf(pc.record.key, pc.part);
}

/** A state change of the part. The idempotency key is new for each change, because the counters and the outcomes change with it. */
export function setPart(pc: PartContext, to: PartState, reason: string, extra: Partial<Pick<SetPartStateAction, 'stateBefore' | 'handle' | 'patch'>> = {}): SetPartStateAction {
  const key = marker(pc.record.key, `part-${String(pc.part.number).padStart(2, '0')}-${to.toLowerCase()}`, pc.record.history.length);
  return { kind: 'set-part-state', storyKey: pc.record.key, part: pc.part.number, to, reason, idempotencyKey: key, ...extra };
}

/** Marks the actions as the work of one part, so a failure of one of them stops only this part (AC-702.9). */
export function forPart(partKey: number, actions: readonly Action[]): Action[] {
  return actions.map((action) => ({ ...action, partKey }));
}

/** A unit of the part. `variables` are the values that the rule already knows. */
export function partUnit(pc: PartContext, promptId: string, extra: Partial<Pick<RunUnitAction, 'variables' | 'partCounter' | 'ref'>> = {}): RunUnitAction {
  return { kind: 'run-unit', storyKey: pc.record.key, promptId, round: nextRound(pc, promptId), partNumber: pc.part.number, ...extra };
}

/** The unit ID of the next run of a prompt, for the commit trailer. */
export function nextUnitId(pc: PartContext, promptId: string): string {
  return partUnitId(pc.record.key, pc.part.number, promptId, nextRound(pc, promptId));
}

const RESUMED_PATTERN = /^railhand:.+:part-(\d+)-resumed-(\d+)$/;

/** How often the part was resumed. A new epoch gives new keys to the writes of a block, so a second block is not mistaken for the first. */
export function resumeEpoch(record: Pick<StoryRecord, 'handled'>, partNumber: number): number {
  const nn = String(partNumber).padStart(2, '0');
  return record.handled.commentIds.filter((id) => RESUMED_PATTERN.exec(id)?.[1] === nn).length;
}

/** The marker that a `resume` of the part adds. */
export function resumedMarker(record: Pick<StoryRecord, 'key' | 'handled'>, partNumber: number): string {
  return `railhand:${record.key}:part-${String(partNumber).padStart(2, '0')}-resumed-${String(resumeEpoch(record, partNumber) + 1)}`;
}

const RETURN_PATTERN = /^railhand:.+:part-(\d+)-return-(\d+)-([A-Z_]+)$/;

/** The state that a part in `FIXING` or `REBASING` returns to after the loop. `PartRecord.stateBefore` has only one level, so the block keeps this one as a marker. */
export function returnMarkerOf(record: Pick<StoryRecord, 'key' | 'handled'>, partNumber: number, state: PartState): string {
  const nn = String(partNumber).padStart(2, '0');
  const used = record.handled.commentIds.filter((id) => RETURN_PATTERN.exec(id)?.[1] === nn).length;
  return `railhand:${record.key}:part-${nn}-return-${String(used + 1)}-${state}`;
}

/** The state that the last block of the part kept from `FIXING` or `REBASING`, or `undefined`. */
export function returnStateOf(record: Pick<StoryRecord, 'handled'>, partNumber: number): PartState | undefined {
  const nn = String(partNumber).padStart(2, '0');
  let best: { n: number; state: string } | undefined;
  for (const id of record.handled.commentIds) {
    const match = RETURN_PATTERN.exec(id);
    if (match?.[1] !== nn) continue;
    const n = Number(match[2]);
    if (best === undefined || n > best.n) best = { n, state: match[3] ?? '' };
  }
  const parsed = best === undefined ? undefined : PartStateSchema.safeParse(best.state);
  return parsed?.success === true ? parsed.data : undefined;
}

/** The marker that a block of the part was for files outside its plan. After a `resume`, Gate 5 reads it (AC-408.11). */
export function outsidePlanMarker(storyKey: string, partNumber: number): string {
  return partMarker(storyKey, 'outside-plan', partNumber);
}

/**
 * The notification and the state change of a block of a part: `BLOCKED` with the state before and all pending outcomes of the
 * part marked as used, so `resume` starts the step again (FR-318). The loop that reached its limit is reset by `resume`.
 * A part in `FIXING` or `REBASING` also keeps the state that it came from (for example `HUMAN_REVIEW`), so `resume` can restore it.
 * With `gates`, the failed gate results that caused the block, the report names them (AC-408.10).
 */
function blockOfPart(pc: PartContext, reason: string, gates: readonly GateReport[] = []): { key: string; report: string; notice: Action; state: Action } {
  const { record, part } = pc;
  // The key uses data that does not change when the record is saved: the epoch of the part and the outcomes and counters of the block.
  const facts = `${pendingPartIds(pc).join(',')}|${Object.values(part.counters).join(',')}`;
  const key = partMarker(record.key, 'blocked', part.number, resumeEpoch(record, part.number)) + `-${createHash('sha256').update(facts).digest('hex').slice(0, 8)}`;
  const report = workflowBlockReport(pc, reason, part, gates);
  const text = { part: part.number, title: `${subTaskOf(pc)} is blocked`, action: blockAction(gates), report };
  const outside = changedOutsidePlan(gates) ? [outsidePlanMarker(record.key, part.number)] : [];
  const nested = (part.state === 'FIXING' || part.state === 'REBASING') && part.stateBefore !== undefined ? [returnMarkerOf(record, part.number, part.stateBefore)] : [];
  const stateBefore = part.state === 'BLOCKED' ? part.stateBefore ?? 'PLANNING' : part.state;
  return { key, report, notice: notify(pc, 'blocked', key, text), state: setPart(pc, 'BLOCKED', reason, { stateBefore, handle: [...pendingPartIds(pc), ...nested, ...outside] }) };
}

/** Stops the part: a notification, then `BLOCKED`. A loop at its limit uses `blockPartAtRoundLimit`. */
export function blockPart(pc: PartContext, reason: string): Action[] {
  const { notice, state } = blockOfPart(pc, reason);
  return [notice, state];
}

/** Like `blockPart`, for a loop of the part that used all its rounds: with a `limit` record and a tracker message (AC-702.12). */
export function blockPartAtRoundLimit(pc: PartContext, rounds: number, reason: string, gates: readonly GateReport[] = []): Action[] {
  const { key, report, notice, state } = blockOfPart(pc, reason, gates);
  const writes = limitWrites(pc, key, report, { partNumber: pc.part.number, step: pc.part.state, rounds, limit: pc.cfg.limits.maxFixRounds, reason });
  return [writes.record, notice, writes.message, state];
}

/** True when the first plan of the part has passed (AC-310.1). */
export function firstPlanPassed(pc: StepContext, part: PartRecord): boolean {
  const state = effectiveState(part);
  return (state !== 'PLANNING' && state !== 'PLAN_REVIEW') || isHandled(pc.record, partMarker(pc.record.key, 'plan-passed', part.number));
}
