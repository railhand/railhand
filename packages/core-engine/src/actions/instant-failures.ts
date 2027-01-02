import type { StoryRecord } from '@railhand/core-api';
import { isUnitStart } from '../engine/tick.ts';
import { breakerAllows } from '../lead/breaker.ts';
import { endTransientSeries } from '../lead/apply-decision.ts';
import { unitFamily } from '../lead/failures.ts';
import { failureId, openRecordRefs, updateFailureRecord } from '../lead/records.ts';
import type { ExecutableLeadAction, Failure } from '../lead/types.ts';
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

/** The part that an action writes to, else the part whose rule gave it (`partKey`, for example a notification or a dependency). */
export function partOf(action: Action): number | undefined {
  return 'part' in action && typeof action.part === 'number' ? action.part : action.partKey;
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

/** The name of a Team Lead action for the waits in memory: its type and the failure, the part or the unit that it is for. */
function leadHoldKey(storyKey: string, lead: ExecutableLeadAction): string {
  const failed = 'failure' in lead ? lead.failure : undefined;
  const subject = failed !== undefined ? failed.unitId : 'partNumber' in lead ? String(lead.partNumber) : 'unit' in lead ? lead.unit : '';
  return `${storyKey}:lead:${lead.type}:${subject}`;
}

/** What tells one write of a family from the next one. A status write is the same write for the same state, also as a `sync`. */
function targetOf(action: Action): string {
  if (action.kind === 'set-state' || action.kind === 'set-part-state') return action.to;
  return 'idempotencyKey' in action ? action.idempotencyKey : '';
}

/** The name of an action for the waits in memory, or `undefined` for an action that never waits there. The stop of a run never waits. */
function holdKey(storyKey: string, action: Action): string | undefined {
  if (action.kind === 'lead') return action.action.type === 'stop-run' ? undefined : leadHoldKey(storyKey, action.action);
  if (!isTrackedAction(action)) return undefined;
  return `${familyOf(storyKey, action)}|${targetOf(action)}`;
}

/** States of a story whose failures the Team Lead does not decide on. */
const UNDECIDED_STATES = new Set(['BLOCKED', 'CANCELLED', 'DONE']);

/**
 * Makes a failed action wait in memory when no saved wait of the Team Lead will hold it, so it does not run again at once: an action
 * of a story that the Team Lead does not decide on, any action while the kill switch is on, and an action of the Team Lead itself.
 */
export function holdUndecided(ctx: ExecContext, action: Action, storyKey: string, state: string | undefined, failure: Failure): void {
  const lead = ctx.options.lead?.cfg;
  const decided = action.kind !== 'lead' && lead?.killSwitch !== true && state !== undefined && !UNDECIDED_STATES.has(state);
  const key = holdKey(storyKey, action);
  if (key === undefined || decided) return;
  ctx.holds.add(key, failure, ctx.clock.now(), lead?.maxWaitMinutes ?? 60);
}

/** Why an action does not run now, and the failed tries that this run answers. */
export interface Hold {
  reason?: string;
  /** Tries whose wait is over. They count as used when the action runs again. */
  released: string[];
}

/** Checks the breaker of the system and the waits that the Team Lead saved for the action (AC-702.1, AC-703.6). */
export async function checkHold(ctx: ExecContext, action: Action, storyKey: string): Promise<Hold> {
  const key = holdKey(storyKey, action);
  const held = key === undefined ? undefined : ctx.holds.until(key, ctx.clock.now());
  if (held !== undefined) return { reason: `The action waits until ${held} after a failure`, released: [] };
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
  const key = holdKey(storyKey, action);
  if (key !== undefined) ctx.holds.clear(key);
  if (!isTrackedAction(action)) return;
  const system = systemOf(action.kind);
  // A best effort action ends well even when its write failed, so it says nothing about the system.
  if (system !== undefined && !('bestEffort' in action)) ctx.options.lead?.breakers.noteSuccess(system);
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
