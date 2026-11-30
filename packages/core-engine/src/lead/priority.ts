import type { PartState, StoryState } from '@railhand/core-api';
import type { LeadConfig, ReadyUnit, Tier } from './types.ts';

const TIER_TEXT: Record<Tier, string> = {
  1: 'fix of an open pull request',
  2: 'review request',
  3: 'coding, gates and fixes',
  4: 'plan',
  5: 'story spec',
  6: 'analysis and knowledge',
};

/** What decides the tier of a unit. */
export interface TierInput {
  /** The state of the part, or of the story for a unit without a part. */
  state: StoryState | PartState;
  /** True when the story is a review request (FR-320). */
  review?: boolean;
  /** True when the part has an open pull request (a fix then has tier 1). */
  openPullRequest?: boolean;
  /** The step name, for example `knowledge`. */
  step?: string;
}

/** The tier of each state, before the rules for a review request and an open pull request. A new state must get a tier here. */
const STATE_TIER: Record<StoryState | PartState, Tier> = {
  REVIEWING: 2,
  REVIEWED: 2,
  PR_REVIEW: 1,
  REBASING: 1,
  PLANNED: 3,
  CODING: 3,
  GATES: 3,
  FIXING: 3,
  AI_REVIEW: 3,
  HUMAN_REVIEW: 3,
  IMPLEMENTING: 3,
  PLANNING: 4,
  PLAN_REVIEW: 4,
  SPEC_DRAFTING: 5,
  SPEC_REVIEW: 5,
  ANALYZING: 6,
  NEEDS_REFINEMENT: 6,
  BLOCKED: 6,
  CANCELLED: 6,
  DONE: 6,
};

/** The tier of a unit (AC-707.1): 1 fixes of open PRs, 2 review requests, 3 coding, 4 plans, 5 story spec, 6 analysis and knowledge. */
export function tierOf(input: TierInput): Tier {
  const { state } = input;
  if (input.review === true) return 2;
  if (input.openPullRequest === true && (state === 'FIXING' || state === 'GATES' || state === 'HUMAN_REVIEW')) return 1;
  return STATE_TIER[state];
}

/** The reason for the position of a unit in the queue, for example `tier 1: CI failed on PR #42` (AC-707.3). */
export function tierReason(unit: Pick<ReadyUnit, 'tier' | 'reason'>): string {
  return `tier ${String(unit.tier)}: ${unit.reason ?? TIER_TEXT[unit.tier]}`;
}

/** True when the unit has been ready for longer than `teamLead.maxReadyHours` (AC-707.2). */
export function isStarved(unit: Pick<ReadyUnit, 'readySince'>, now: Date, cfg: Pick<LeadConfig, 'maxReadyHours'>): boolean {
  return now.getTime() - Date.parse(unit.readySince) > cfg.maxReadyHours * 3_600_000;
}

function compare(a: ReadyUnit, b: ReadyUnit): number {
  return a.tier - b.tier || a.storyPriority - b.storyPriority || (a.partNumber ?? 0) - (b.partNumber ?? 0) || Date.parse(a.readySince) - Date.parse(b.readySince) || a.id.localeCompare(b.id);
}

/**
 * Puts the ready units in the order they run (FR-707): a unit that is ready for too long first (oldest first),
 * then by tier, story priority (1 is the highest), part number and ready time (oldest first).
 * It returns a new list and does not change the units.
 */
export function orderReady(units: readonly ReadyUnit[], now: Date, cfg: Pick<LeadConfig, 'maxReadyHours'>): ReadyUnit[] {
  const starved = units.filter((unit) => isStarved(unit, now, cfg)).sort((a, b) => Date.parse(a.readySince) - Date.parse(b.readySince) || compare(a, b));
  const rest = units.filter((unit) => !isStarved(unit, now, cfg)).sort(compare);
  return [...starved, ...rest];
}
