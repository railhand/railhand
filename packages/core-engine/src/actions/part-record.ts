import type { PartRecord } from '@railhand/core-api';
import type { SubTaskPlan } from '../workflow/actions.ts';

/** The record of a new part in the state `PLANNING`. */
export function partRecord(plan: SubTaskPlan, subTaskKey: string): PartRecord {
  return {
    number: plan.number,
    title: plan.title,
    slug: plan.slug,
    subTaskKey,
    state: 'PLANNING',
    specHash: plan.specHash,
    planVersion: 0,
    dependsOn: plan.dependsOn,
    counters: { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 },
    findingFingerprints: [],
    handledThreadIds: [],
  };
}
