import type { PartRecord, PartState, StoryState } from '@railhand/core-api';
import { effectiveState, isActivePart } from './part-state.ts';

/** The states of the story that the parts never change (AC-315.2). */
const OWN_STATES: readonly StoryState[] = ['ANALYZING', 'NEEDS_REFINEMENT', 'SPEC_DRAFTING', 'SPEC_REVIEW', 'BLOCKED', 'CANCELLED'];

/** Part states before the first plan has passed. A part in one of them is not "past PLANNED". */
const BEFORE_CODING: readonly PartState[] = ['PLANNING', 'PLAN_REVIEW', 'PLANNED'];

/**
 * The story state from its parts (AC-315.1, AC-315.2). The story keeps its own state in the early states and when it is
 * blocked or cancelled, and when no part counts.
 */
export function deriveStoryState(ownState: StoryState, parts: readonly PartRecord[]): StoryState {
  if (OWN_STATES.includes(ownState)) return ownState;
  const states = parts.filter(isActivePart).map(effectiveState);
  if (states.length === 0) return ownState;
  if (states.every((state) => state === 'DONE')) return 'DONE';
  if (states.every((state) => BEFORE_CODING.includes(state))) return 'PLANNING';
  if (states.every((state) => state === 'HUMAN_REVIEW' || state === 'DONE')) return 'HUMAN_REVIEW';
  return 'IMPLEMENTING';
}
