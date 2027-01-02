import type { PartRecord, PartState } from '@railhand/core-api';

/** The state of a blocked part is its state before (AC-315.1). */
export function effectiveState(part: PartRecord): PartState {
  return part.state === 'BLOCKED' ? (part.stateBefore ?? 'PLANNING') : part.state;
}

/** A part that counts: it is not removed by a changed spec and not cancelled. */
export function isActivePart(part: PartRecord): boolean {
  return part.removed !== true && part.state !== 'CANCELLED';
}

/** Part states that are past `PLANNED` and before `HUMAN_REVIEW`: they hold a slot of `limits.maxParallelParts` (AC-310.1). `BLOCKED` is not one of them (AC-310.4). */
export const RUNNING_PART_STATES: readonly PartState[] = ['CODING', 'GATES', 'AI_REVIEW', 'FIXING', 'PR_REVIEW', 'REBASING'];
