import type { FailureWhat, StoryRecord } from '@railhand/core-api';
import type { ExecContext } from '../actions/context.ts';
import { pendingOutcomes, readOutcomes } from '../actions/outcomes.ts';
import { addHandled } from '../actions/record-actions.ts';
import { lastFailureOf, unitFamily } from './failures.ts';
import { openFailureRecord } from './records.ts';
import { leadOf } from './runtime.ts';
import type { Failure, LeadChoice } from './types.ts';

/** The record keeps the last 20 decisions (core-api `StoryRecord.decisions`). */
export const MAX_DECISIONS = 20;

/** The unit ID of the next run after a failed run: the same family with the round plus one. */
export function nextUnitId(unitId: string): string {
  const cut = unitId.lastIndexOf(':');
  const round = Number(unitId.slice(cut + 1));
  return Number.isInteger(round) ? `${unitId.slice(0, cut)}:${String(round + 1)}` : unitId;
}

/**
 * The hint of the Team Lead for a unit (AC-704.3). It is the hint of a saved `retry-with-hint` decision about
 * the run just before this one. The workflow passes it as the variable `leadHint`.
 */
export function leadHintFor(record: Pick<StoryRecord, 'decisions'>, unitId: string): string | undefined {
  const found = record.decisions.find((decision) => decision.action === 'retry-with-hint' && decision.hint !== undefined && nextUnitId(decision.unit) === unitId);
  return found?.hint;
}

/** Ends the count of transient retries of a unit family. */
export function endTransientSeries(record: StoryRecord, family: string): void {
  Reflect.deleteProperty(record.counters.transientRetries, family);
}

/**
 * Keeps the count of transient retries of a unit family in the record, so the retry limit does not depend on the last 20 decisions.
 * A transient decision adds one. The block at the limit ends the series, so a `resume` starts with a new count.
 */
function countTransient(record: StoryRecord, family: string, rule: LeadChoice['rule']): void {
  if (rule === 'LEAD-TRANSIENT') record.counters.transientRetries[family] = (record.counters.transientRetries[family] ?? 0) + 1;
  else if (rule === 'LEAD-TRANSIENT-LIMIT') endTransientSeries(record, family);
}

const STATUS = { wait: 'waiting', block: 'blocked' } as const;

/**
 * Saves the choice in the story record before the action runs (AC-704.7) and writes the failure record.
 * It does nothing when the record has a decision for this unit already. Returns true when it saved a new one.
 */
export async function saveDecision(ctx: ExecContext, storyKey: string, failure: Failure, choice: LeadChoice, inputs: Record<string, unknown>, what?: FailureWhat): Promise<boolean> {
  const lead = leadOf(ctx);
  const time = ctx.clock.now().toISOString();
  const flag = { saved: false };
  const record = await ctx.update(storyKey, (current) => {
    if (current.decisions.some((decision) => decision.unit === failure.unitId)) return;
    flag.saved = true;
    current.decisions.push({
      time,
      unit: failure.unitId,
      rule: choice.rule,
      action: choice.action,
      reason: choice.reason,
      ...(choice.hint === undefined ? {} : { hint: choice.hint }),
      ...(choice.waitUntil === undefined ? {} : { waitUntil: choice.waitUntil }),
    });
    if (current.decisions.length > MAX_DECISIONS) current.decisions.splice(0, current.decisions.length - MAX_DECISIONS);
    current.lastFailure = lastFailureOf(failure);
    countTransient(current, unitFamily(failure.unitId), choice.rule);
  });
  if (!flag.saved) return false;
  const family = unitFamily(failure.unitId);
  const attempt = choice.rule === 'LEAD-TRANSIENT' ? (record.counters.transientRetries[family] ?? 1) : record.decisions.filter((decision) => unitFamily(decision.unit) === family).length;
  const status = choice.action === 'wait' || choice.action === 'block' ? STATUS[choice.action] : 'retrying';
  const transient = choice.rule === 'LEAD-TRANSIENT' || choice.rule === 'LEAD-TRANSIENT-LIMIT';
  const log = ctx.runLog(storyKey);
  await openFailureRecord(log, failure, { status, attempt, limit: transient ? lead.cfg.maxTransientRetries : lead.cfg.maxFixRounds, decision: choice.action, ...(what === undefined ? {} : { what }) });
  const last = lastFailureOf(failure);
  await log.append({ kind: 'lead-decision', storyKey, unit: failure.unitId, rule: choice.rule, action: choice.action, reason: choice.reason, inputs, step: last.step, failureKind: last.kind, fingerprint: last.fingerprint, failureTime: last.time, ...(choice.waitUntil === undefined ? {} : { waitUntil: choice.waitUntil }) });
  return true;
}

/** Marks the decision of a unit as applied, so a restart does not run it again. */
export async function markApplied(ctx: ExecContext, storyKey: string, unitId: string): Promise<void> {
  await ctx.update(storyKey, (record) => {
    const found = record.decisions.find((decision) => decision.unit === unitId);
    if (found !== undefined) found.applied = true;
  });
}

/**
 * Uses the failed outcome, so `decide` runs the unit again with the next round (workflow part 1, "Failures").
 * The wait entry of the unit is removed. The same save does all changes.
 */
export async function consumeFailure(ctx: ExecContext, storyKey: string, failure: Failure): Promise<void> {
  await ctx.update(storyKey, (record) => {
    addHandled(record, [failure.unitId]);
    record.due = record.due.filter((entry) => entry.unit !== failure.unitId);
  });
}

/** The IDs of the pending outcomes of a story, or of one part of it, with the unit of the failure. A block and a replan use them. */
export async function pendingIdsOf(ctx: ExecContext, record: StoryRecord, partNumber: number | undefined, unitId: string | undefined): Promise<string[]> {
  const all = await readOutcomes(ctx.paths.storyDir(record.key));
  const pending = pendingOutcomes(all, record).filter((outcome) => partNumber === undefined || outcome.partNumber === partNumber);
  return [...new Set([...pending.map((outcome) => outcome.id), ...(unitId === undefined ? [] : [unitId])])];
}
