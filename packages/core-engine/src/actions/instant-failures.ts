import type { StoryRecord } from '@railhand/core-api';
import { isUnitStart } from '../engine/tick.ts';
import { breakerAllows } from '../lead/breaker.ts';
import { endTransientSeries } from '../lead/apply-decision.ts';
import { unitFamily } from '../lead/failures.ts';
import { failureId, openRecordRefs, updateFailureRecord } from '../lead/records.ts';
import { readRunLog } from '../log/run-log.ts';
import type { Action, ActionKind } from '../workflow/actions.ts';
import { partUnitId } from '../workflow/ids.ts';
import { META } from './action-meta.ts';
import type { ExecContext } from './context.ts';
import { addHandled } from './record-actions.ts';

/**
 * Failures of the actions that run in the tick (push, pull request, comment, rebase, review, tracker writes).
 * They are not units, but the Team Lead handles them like a unit failure (AC-702.1, AC-702.5, AC-703.6):
 * each failed try has its own unit ID `<story>[-<part>]:<kind>:<try>`, the Team Lead saves a wait for it, and the executor
 * does not run the action again before the wait is over or while the breaker of its system is open.
 */

/** The system of a write, by the names that `ReadyUnit.needs` and the breakers use. `undefined` for a local action. */
export function systemOf(kind: ActionKind): string | undefined {
  return META[kind].system;
}

/** True for an action whose failure gets a unit identity of its own. Unit starts, Team Lead actions and the failure report have their own rules. */
export function isTrackedAction(action: Action): boolean {
  return !isUnitStart(action) && action.kind !== 'lead' && action.kind !== 'report-failure' && action.kind !== 'accept-start';
}

/** The part of an action, when it belongs to one. */
export function partOf(action: Action): number | undefined {
  return 'part' in action && typeof action.part === 'number' ? action.part : undefined;
}

/** The unit ID without the try number, for example `TASK-0001-01:commit-push`. */
export function familyOf(storyKey: string, action: Action): string {
  const part = partOf(action);
  return part === undefined ? `${storyKey}:${action.kind}` : unitFamily(partUnitId(storyKey, part, action.kind, 1));
}

function tryOf(unitId: string, family: string): number {
  if (!unitId.startsWith(`${family}:`)) return 0;
  const number = Number(unitId.slice(family.length + 1));
  return Number.isInteger(number) ? number : 0;
}

/** The unit ID of the next failed try: one more than the highest try that the record knows (decisions, waits and used failures). */
export function nextTryId(record: StoryRecord | undefined, family: string): string {
  const known = record === undefined ? [] : [...record.decisions.map((entry) => entry.unit), ...record.due.map((entry) => entry.unit), ...record.handled.commentIds];
  return `${family}:${String(Math.max(0, ...known.map((id) => tryOf(id, family))) + 1)}`;
}

/** Why an action does not run now, and the failed tries that this run answers. */
export interface Hold {
  reason?: string;
  /** Tries whose wait is over. They count as used when the action runs again. */
  released: string[];
}

/** Checks the breaker of the system and the waits that the Team Lead saved for the action (AC-702.1, AC-703.6). */
export async function checkHold(ctx: ExecContext, action: Action, storyKey: string): Promise<Hold> {
  if (!isTrackedAction(action)) return { released: [] };
  const system = systemOf(action.kind);
  const state = system === undefined ? undefined : ctx.options.lead?.breakers.states().find((entry) => entry.system === system);
  if (!breakerAllows(state)) return { reason: `The breaker of ${system ?? 'the system'} is open`, released: [] };
  const record = await ctx.state.load(storyKey).catch(() => undefined);
  if (record === undefined) return { released: [] };
  const family = familyOf(storyKey, action);
  const waits = record.due.filter((entry) => unitFamily(entry.unit) === family);
  const now = ctx.clock.now().getTime();
  const open = waits.find((entry) => Date.parse(entry.time) > now);
  if (open !== undefined) return { reason: `The action waits until ${open.time} after a failure`, released: [] };
  return { released: waits.map((entry) => entry.unit) };
}

/** The wait of the earlier tries is over: they are used and their waits are removed, in one save. The failure records change to `retrying`. */
export async function releaseTries(ctx: ExecContext, storyKey: string, units: readonly string[]): Promise<void> {
  if (units.length === 0) return;
  await ctx.update(storyKey, (record) => {
    addHandled(record, units);
    record.due = record.due.filter((entry) => !units.includes(entry.unit));
  });
  for (const unit of units) {
    await updateFailureRecord(ctx.runLog(storyKey), failureId(unit), 'retrying', { reason: 'The wait is over, the action runs again.' });
  }
}

/**
 * After a successful run: closes the open failure records of the action, ends the count of its transient retries and tells the
 * breaker that the system works.
 */
export async function settleSuccess(ctx: ExecContext, action: Action, storyKey: string): Promise<void> {
  if (!isTrackedAction(action)) return;
  const system = systemOf(action.kind);
  if (system !== undefined) ctx.options.lead?.breakers.noteSuccess(system);
  const record = await ctx.state.load(storyKey).catch(() => undefined);
  const family = familyOf(storyKey, action);
  if (record === undefined) return;
  const failed = family in record.counters.transientRetries || record.decisions.some((entry) => unitFamily(entry.unit) === family);
  if (!failed) return;
  const events = await readRunLog(ctx.paths.runLog(storyKey)).catch(() => []);
  for (const open of openRecordRefs(events).filter((entry) => entry.family === family)) {
    await updateFailureRecord(ctx.runLog(storyKey), open.id, 'resolved', { reason: 'The action ended well.' });
  }
  await ctx.update(storyKey, (current) => {
    endTransientSeries(current, family);
  });
}
