import type { Action } from '../workflow/actions.ts';
import type { ExecutableLeadAction, LeadAction } from './types.ts';

/** The `storyKey` of a Team Lead action that belongs to no story. The executor uses it only to group failures. */
export const PROCESS_KEY = '(process)';

/** The story that a Team Lead action belongs to. A breaker belongs to no story. */
export function leadStoryKey(action: ExecutableLeadAction): string {
  return action.type === 'breaker' ? PROCESS_KEY : action.storyKey;
}

/**
 * Turns the result of `decideLead` into actions for the executor. A `start` becomes the actions of its unit,
 * every other Team Lead action is wrapped in one `lead` action.
 */
export function leadToActions(actions: readonly LeadAction[]): Action[] {
  const out: Action[] = [];
  for (const action of actions) {
    if (action.type === 'start') out.push(...action.unit.actions);
    else out.push({ kind: 'lead', storyKey: leadStoryKey(action), action });
  }
  return out;
}
