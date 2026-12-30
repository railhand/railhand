import { AgentResultSchema } from '@railhand/core-api';
import type { StepFailure } from '../engine/services.ts';
import { partMarker } from './ids.ts';
import type { UnitDone } from './types.ts';

/**
 * A unit of a part can end well and say that the plan is wrong (AC-310.3). The workflow reports this once and saves a marker.
 * The Team Lead reads the problem from the outcome again while the outcome is not used, so no restart can lose it.
 */

/** The marker that says the workflow reported the plan problem of a unit. */
export function planProblemMarker(storyKey: string, partNumber: number, unitId: string): string {
  return `${partMarker(storyKey, 'plan-problem', partNumber)}:${unitId}`;
}

/** The failure of a unit whose result says that the plan is wrong. `undefined` for any other result. */
export function planProblemFailure(outcome: UnitDone, at: { storyKey: string; partNumber: number; state: string; time: string }): StepFailure | undefined {
  const parsed = AgentResultSchema.safeParse(outcome.result);
  const planProblem = parsed.success ? parsed.data.planProblem : undefined;
  if (planProblem === undefined) return undefined;
  return { ...at, unitId: outcome.id, step: outcome.promptId, kind: 'agent', message: planProblem.reason, planProblem };
}
