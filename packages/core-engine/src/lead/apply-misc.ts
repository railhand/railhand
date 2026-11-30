import { errorMessage } from '@railhand/core-api';
import type { ExecContext } from '../actions/context.ts';
import { addHandled } from '../actions/record-actions.ts';
import { endTransientSeries } from './apply-decision.ts';
import { PROCESS_KEY } from './to-actions.ts';
import { updateFailureRecord, FAILURE_EVENT } from './records.ts';
import { leadOf } from './runtime.ts';
import type { BreakerLeadAction, CloseRecordLeadAction, NoteLeadAction, RestartLeadAction, StopRunLeadAction, WaitLeadAction } from './types.ts';

/** Counts a restart of an orphan unit (AC-703.1, AC-703.4). The unit itself starts with the `start` action. */
export async function applyRestart(ctx: ExecContext, action: RestartLeadAction): Promise<void> {
  await ctx.update(action.storyKey, (record) => {
    record.counters.restarts[action.unit] = action.count;
  });
  await ctx.runLog(action.storyKey).append({ kind: 'lead-decision', storyKey: action.storyKey, unit: action.unit, rule: 'LEAD-ORPHAN', action: 'restart', reason: 'The unit was stopped by a restart of the process and starts again.', inputs: { restarts: action.count } });
}

/** Stops a running unit when the kill switch is on (AC-703.7). */
export async function applyStopRun(ctx: ExecContext, action: StopRunLeadAction): Promise<void> {
  leadOf(ctx).stopRun(action.unit);
  await ctx.runLog(action.storyKey).append({ kind: 'lead-decision', storyKey: action.storyKey, unit: action.unit, rule: action.rule, action: 'stop-run', reason: 'The kill switch is on.', inputs: {} });
}

/** Makes a ready unit wait until a time, for example because its system answered 429 (AC-702.7). The time is saved in the record. */
export async function applyWait(ctx: ExecContext, action: WaitLeadAction): Promise<void> {
  await ctx.update(action.storyKey, (record) => {
    record.due = [...record.due.filter((entry) => entry.unit !== action.unit), { unit: action.unit, time: action.until }];
  });
  await ctx.runLog(action.storyKey).append({ kind: 'lead-decision', storyKey: action.storyKey, unit: action.unit, rule: action.rule, action: 'wait', reason: action.reason, waitUntil: action.until, inputs: {} });
}

/** Writes a note once. The marker in the record stops a second note. */
export async function applyNote(ctx: ExecContext, action: NoteLeadAction): Promise<void> {
  await ctx.update(action.storyKey, (record) => {
    addHandled(record, [action.marker]);
  });
  await ctx.runLog(action.storyKey).append({ kind: action.event, storyKey: action.storyKey, ...action.details });
}

/** Closes a failure record because the unit ended well (AC-706.1). The count of transient retries of the family ends too. */
export async function applyCloseRecord(ctx: ExecContext, action: CloseRecordLeadAction): Promise<void> {
  await ctx.update(action.storyKey, (record) => {
    endTransientSeries(record, action.family);
  });
  await updateFailureRecord(ctx.runLog(action.storyKey), action.recordId, 'resolved', { reason: 'The unit ended well.' });
}

/**
 * Saves the state of a breaker and tells the people when it opens or closes (AC-703.6).
 * A failing notifier is logged and never fails the step.
 */
export async function applyBreaker(ctx: ExecContext, action: BreakerLeadAction): Promise<void> {
  const lead = leadOf(ctx);
  const { state } = action;
  lead.breakers.apply(state);
  await lead.saveBreakers?.();
  const recordId = `B-${state.system}`;
  const log = lead.processLog;
  await log.append({ kind: 'lead-decision', storyKey: PROCESS_KEY, rule: 'LEAD-BREAKER', action: action.event ?? state.status, system: state.system, state, inputs: { failures: state.failures } });
  if (action.event === undefined) return;
  if (action.event === 'opened') {
    await log.append({ kind: FAILURE_EVENT, recordId, status: 'waiting', step: 'breaker', what: 'breaker', errorKind: 'transient', message: `The breaker of ${state.system} is open after ${String(state.failures)} transient failures in a row.`, attempt: state.failures, decision: 'open', logExcerpt: '' });
  } else {
    await updateFailureRecord(log, recordId, 'resolved', { decision: 'close', reason: 'A test unit ended well.' });
  }
  const title = action.event === 'opened' ? `Breaker of ${state.system} is open` : `Breaker of ${state.system} is closed`;
  const text = action.event === 'opened' ? `No new unit that needs ${state.system} starts for a while. Running units continue.` : `Units that need ${state.system} start again.`;
  try {
    await ctx.ports.notifier.notify({ kind: 'breaker', title, action: text, where: ctx.paths.processLog, recipients: lead.recipients });
  } catch (error) {
    ctx.options.logger?.warn('Notifier failed', { kind: 'breaker', error: errorMessage(error) });
  }
}
