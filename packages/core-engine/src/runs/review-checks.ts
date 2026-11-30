import type { Finding, ReviewCheck } from '@railhand/core-api';
import { matchesAny } from '../gates/glob.ts';

/** One review run that a gate or a review request plans (FR-607, AC-409.1). */
export interface PlannedReview {
  /** The prompt ID for a core review, or the ID of the plugin review check. */
  id: string;
  /** The prompt that the unit runs. */
  promptId: string;
  /** `core` for the two fixed reviews, `plugin` for a review check of a plugin. */
  origin: 'core' | 'plugin';
}

/** The two fixed reviews. They run for each diff, in this order. */
export const CORE_REVIEWS: readonly PlannedReview[] = [
  { id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' },
  { id: 'review-code-standards', promptId: 'review-code-standards', origin: 'core' },
];

/** The finding that tells a plugin review check did not run. It only adds to the review and never blocks it (AC-607.2). */
export function notRunFinding(id: string, reason: string): Finding {
  return { id: `${id}-not-run`, severity: 'MEDIUM', ruleId: 'REVIEW-CHECK-NOT-RUN', quote: id, text: `The review check ${id} did not run: ${reason}`, fix: 'Check the plugin review check and run the review again.' };
}

/**
 * The review checks of the registry whose `appliesTo` globs match at least one changed file (AC-607.1).
 * A check that matches no file does not run.
 */
export function selectReviewChecks(checks: readonly ReviewCheck[], changedPaths: readonly string[]): ReviewCheck[] {
  return checks.filter((check) => changedPaths.some((path) => matchesAny(check.appliesTo, path)));
}

/**
 * The review runs for a diff: the two fixed reviews, then each plugin check that applies. A check whose prompt is already planned
 * (two checks with one prompt) runs once. A review check only adds findings. It never changes a gate result or the next state (AC-607.2).
 */
export function plannedReviews(checks: readonly ReviewCheck[], changedPaths: readonly string[]): PlannedReview[] {
  const planned: PlannedReview[] = [...CORE_REVIEWS];
  for (const check of selectReviewChecks(checks, changedPaths)) {
    if (planned.some((entry) => entry.promptId === check.prompt)) continue;
    planned.push({ id: check.id, promptId: check.prompt, origin: 'plugin' });
  }
  return planned;
}
