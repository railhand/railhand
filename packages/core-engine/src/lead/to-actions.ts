import type { RunLogEvent } from '../log/run-log.ts';
import type { Action } from '../workflow/actions.ts';
import { tierReason } from './priority.ts';
import type { ExecutableLeadAction, LeadAction, StartLeadAction } from './types.ts';

/** The `storyKey` of a Team Lead action that belongs to no story. The executor uses it only to group failures. */
export const PROCESS_KEY = '(process)';

/** The story that a Team Lead action belongs to. A breaker belongs to no story. */
export function leadStoryKey(action: ExecutableLeadAction): string {
  return action.type === 'breaker' ? PROCESS_KEY : action.storyKey;
}

/** The part of a Team Lead action, so a failed one stops only this part (AC-702.9). */
function partKeyOf(action: ExecutableLeadAction): { partKey?: number } {
  const failed = 'failure' in action ? action.failure : undefined;
  const partKey = 'partNumber' in action ? action.partNumber : failed?.partNumber;
  return partKey === undefined ? {} : { partKey };
}

/**
 * Turns the result of `decideLead` into actions for the executor. A `start` becomes the actions of its unit,
 * every other Team Lead action is wrapped in one `lead` action.
 */
export function leadToActions(actions: readonly LeadAction[]): Action[] {
  const out: Action[] = [];
  for (const action of actions) {
    if (action.type === 'start') out.push(...action.unit.actions);
    else out.push({ kind: 'lead', storyKey: leadStoryKey(action), ...partKeyOf(action), action });
  }
  return out;
}

/** The `lead-decision` event of a unit that starts, with its rule, its reason and its inputs (AC-701.3). */
export function startEventOf(start: StartLeadAction): RunLogEvent {
  const { unit } = start;
  const rule = start.rule ?? 'LEAD-START';
  const reason = rule === 'LEAD-STARVATION' ? 'The unit waited longer than teamLead.maxReadyHours, so it runs first.' : tierReason(unit);
  const inputs = { tier: unit.tier, storyPriority: unit.storyPriority, readySince: unit.readySince };
  return { kind: 'lead-decision', storyKey: unit.storyKey, unit: unit.id, rule, action: 'start', reason, inputs };
}
