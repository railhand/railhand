import type { CheckRun, PlanTask, PullRequestDetails, Review, ReviewThread, Signal } from '@railhand/core-api';

/** What the profile of the repository says about the trust in the work (AC-312.6, AC-312.7). */
export type Autonomy = 'full' | 'build-only' | 'unverified';

/** A bot thread that a fix round handles. It waits for the push, then the reply goes out (AC-313.2). */
export interface PendingThread {
  id: string;
  /** The text of the reply. The executor adds the link of the commit. */
  reply: string;
}

/** What the executor saved about the delivery of one part (file `delivery.json` in the sub-task folder). */
export interface Delivery {
  /** UTC time of the last push. */
  pushedAt?: string;
  /** The head of the part branch on the remote that the checkout has: the last push, or the last commits that it took. A force push expects it (AC-316.7). */
  headSha?: string;
  /** The commit for which a bot review was requested. */
  botRequestedFor?: string;
  /** UTC time of the bot review request. The wait for the bot review is counted from it. */
  botRequestedAt?: string;
  /** UTC time of the last `resume` of the part. The waits for a check and for the bot review start again from it. */
  waitSince?: string;
  /** True when the code host has no bot review (`requestBotReview` answered `disabled`). */
  botDisabled?: boolean;
  pendingThread?: PendingThread;
  /** Pull request threads whose reply needs a human decision (AC-313.2, D-100). */
  needsHumanThreads?: string[];
  /** Lines for the PR report, for example a check that has not started. */
  warnings?: string[];
}

/** The settings of the code host of the repository that the rules need. */
export interface HostFacts {
  botReviewer: 'copilot' | 'none';
  reviewers: string[];
  reviewerTeams: string[];
}

/** The facts of one part that `observe` read. All fields except the delivery are optional. */
export interface PartObservation {
  number: number;
  /** The files `plan.md` and `tasks.json` of the sub-task folder. */
  plan?: { plan: string; tasks: PlanTask[] };
  delivery?: Delivery;
  /** True when `delivery.json` cannot be read. There is no `delivery` then, and `resume` leaves the part blocked (D-159). */
  brokenDelivery?: boolean;
  /** Signals of the sub-task, for example `resume` of a blocked part. */
  signals?: Signal[];
  /** The pull request, read when the part has one. */
  pr?: PullRequestDetails;
  /** Names of the required checks of the repository. */
  requiredChecks?: string[];
  requireUpToDate?: boolean;
  /** The checks of the head commit. */
  checks?: CheckRun[];
  /** The log of each failed check by check ID. The rules cut it to 200 lines. */
  checkLogs?: Record<string, string>;
  threads?: ReviewThread[];
  /** The newest bot review after the last push. */
  botReview?: Review;
  host?: HostFacts;
}
