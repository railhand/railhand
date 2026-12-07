import type { PartState, StoryState } from '@railhand/core-api';

/** One key for each story state. The type makes the compiler stop when core-api adds a state. */
const STORY: Record<StoryState, true> = {
  ANALYZING: true,
  NEEDS_REFINEMENT: true,
  SPEC_DRAFTING: true,
  SPEC_REVIEW: true,
  PLANNING: true,
  IMPLEMENTING: true,
  HUMAN_REVIEW: true,
  REVIEWING: true,
  REVIEWED: true,
  BLOCKED: true,
  CANCELLED: true,
  DONE: true,
};

/** One key for each part state. */
const PART: Record<PartState, true> = {
  PLANNING: true,
  PLAN_REVIEW: true,
  PLANNED: true,
  CODING: true,
  GATES: true,
  AI_REVIEW: true,
  FIXING: true,
  PR_REVIEW: true,
  REBASING: true,
  HUMAN_REVIEW: true,
  DONE: true,
  BLOCKED: true,
  CANCELLED: true,
};

/** The story states in the order of `StoryState` (AC-1811.3). A module imports `core-api` for types only, so the list is local. */
export const STORY_STATES = Object.keys(STORY) as StoryState[];
/** The part states in the order of `PartState`. */
export const PART_STATES = Object.keys(PART) as PartState[];
