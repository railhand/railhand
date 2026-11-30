import type { Finding, Severity } from '@railhand/core-api';

/** Reads the pull request of a review request and makes its checkout (AC-320.1 to AC-320.3). It never builds or runs code (AC-320.4). */
export interface ReviewReadAction {
  kind: 'review-read';
  storyKey: string;
  round: number;
}

/** Runs the diff only checks of Gate 5 on the checkout and plans the review runs (AC-320.3, FR-607). */
export interface ReviewGatesAction {
  kind: 'review-gates';
  storyKey: string;
  round: number;
}

/** Posts one review with the event `COMMENT` for the findings (AC-320.5). With no finding left it posts nothing. */
export interface CreateReviewAction {
  kind: 'create-review';
  storyKey: string;
  round: number;
  findings: Finding[];
  minSeverity: Severity;
  maxComments: number;
  idempotencyKey: string;
}

export type ReviewAction = ReviewReadAction | ReviewGatesAction | CreateReviewAction;
