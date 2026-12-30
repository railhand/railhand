import type { PartRecord, PartState, Plan } from '@railhand/core-api';
import type { Edge } from './dependencies.ts';
import type { PendingThread } from './part-types.ts';

/** The counters of a part (loops of FR-411). */
export type PartCounterName = keyof PartRecord['counters'];

/** Changes of a part record that go with a state change. */
export interface PartPatch {
  /** Sets these counters to the given values. */
  counters?: Partial<PartRecord['counters']>;
  branch?: string;
  planVersion?: number;
  specHash?: string;
  dependsOn?: number[];
}

/** Changes the state of a part, sets the tracker status of its sub-task and marks outcomes as used. */
export interface SetPartStateAction {
  kind: 'set-part-state';
  storyKey: string;
  part: number;
  to: PartState;
  /** The state to return to. Not set means no saved state. */
  stateBefore?: PartState;
  reason: string;
  /** IDs that are added to `handled.commentIds` in the same save. */
  handle?: string[];
  patch?: PartPatch;
  /** Only writes the tracker status of the state that the part has, after a write that failed. */
  sync?: true;
  idempotencyKey: string;
}

/** Writes `plan.md` and `tasks.json` in the sub-task folder (AC-309.1). */
export interface WritePlanFilesAction {
  kind: 'write-plan-files';
  storyKey: string;
  part: number;
  plan: Plan;
}

/** Attaches the spec part, the plan and the tasks to the sub-task (AC-309.4). */
export interface AttachPlanAction {
  kind: 'attach-plan';
  storyKey: string;
  part: number;
  version: number;
  idempotencyKey: string;
}

/** Saves the "blocked by" links of the parts (AC-308.1). It never removes a link (AC-308.3). */
export interface SetDependenciesAction {
  kind: 'set-dependencies';
  storyKey: string;
  edges: Edge[];
  idempotencyKey: string;
}

/** Closes the sub-task of a part that a changed spec removed, and marks the part as removed (AC-307.3). */
export interface CloseSubtaskAction {
  kind: 'close-subtask';
  storyKey: string;
  part: number;
  idempotencyKey: string;
}

/** Makes the checkout of a part (FR-803). An existing checkout stays. `branch` clones the pushed branch of the part. */
export interface CreateCheckoutAction {
  kind: 'create-checkout';
  storyKey: string;
  part: number;
  from: 'default' | 'branch';
}

/** Removes the checkout of a part when its work is safe on the remote (AC-803.3). */
export interface RemoveCheckoutAction {
  kind: 'remove-checkout';
  storyKey: string;
  part: number;
}

/** Changes the saved delivery facts of a part. */
export interface UpdateDeliveryAction {
  kind: 'update-delivery';
  storyKey: string;
  part: number;
  /** `pendingThread: null` removes the saved thread. `needsHumanThreads: null` clears the saved list. */
  patch: { pendingThread?: PendingThread | null; needsHumanThreads?: string[] | null; warnings?: string[]; waitSince?: string };
}

/** Stops the runs of the parts, then the story run (AC-318.1). */
export interface StopRunsAction {
  kind: 'stop-runs';
  storyKey: string;
  parts: number[];
}

/** Which gates of the code run (FR-401). `fix` and `pre-pr` are Gates 2 to 5, `review` is Gate 6. */
export type CodeGateStage = 'fix' | 'pre-pr' | 'review';

/** Runs the code gates of a part in its checkout (AC-311.1). */
export interface RunCodeGatesAction {
  kind: 'run-code-gates';
  storyKey: string;
  part: number;
  stage: CodeGateStage;
  round: number;
}

/** What goes into a commit message (AC-312.1). */
export interface CommitInfo {
  /** `feat` or `fix`. */
  type: 'feat' | 'fix';
  title: string;
  /** The unit that made the change. It becomes the trailer `Railhand-Unit` (workflow section 4.2). */
  unitId: string;
}

/** Commits the work of a part and pushes the branch (AC-312.1). `push: false` only commits, so a read-only review sees a clean checkout. */
export interface CommitPushAction {
  kind: 'commit-push';
  storyKey: string;
  part: number;
  push: boolean;
  /** Uses `--force-with-lease` (AC-316.3). It is only for the branch of the part. */
  force?: boolean;
  commit: CommitInfo;
  idempotencyKey: string;
}

/** The title and the text of a pull request that `write-pr-description` made. */
export interface PrText {
  title: string;
  body: string;
}

/** Opens a draft pull request or updates the existing one (AC-312.2). Without `text` the saved text is used. */
export interface OpenOrUpdatePrAction {
  kind: 'open-or-update-pr';
  storyKey: string;
  part: number;
  text?: PrText;
  /** The unresolved bot comments that stay open (AC-313.4). */
  openComments: string[];
  /** More lines for the report, for example a check that has not started (AC-312.5). */
  warnings: string[];
  idempotencyKey: string;
}

/** Requests the human reviewers (AC-314.1). */
export interface RequestReviewersAction {
  kind: 'request-reviewers';
  storyKey: string;
  part: number;
  users: string[];
  teams: string[];
}

/** Requests the review of the bot (AC-313.1). */
export interface RequestBotReviewAction {
  kind: 'request-bot-review';
  storyKey: string;
  part: number;
}

/** Replies to a thread with the link of the new commit, and resolves it. The thread ID goes to `handledThreadIds` (AC-313.2, AC-313.3). */
export interface ReplyThreadAction {
  kind: 'reply-thread';
  storyKey: string;
  part: number;
  threadId: string;
  reply: string;
  /** True adds the link of the pushed commit to the reply. */
  withCommitLink: boolean;
  /** True resolves the thread. The rule sets it only for threads that a bot opened. */
  resolve: boolean;
  idempotencyKey: string;
}

/** Posts a comment on the pull request as a review of the kind `COMMENT`. It is sent once for each key. */
export interface PostPrCommentAction {
  kind: 'post-pr-comment';
  storyKey: string;
  part: number;
  body: string;
  /** A comment that must not stop the other actions: a failed post is only logged. */
  bestEffort?: true;
  idempotencyKey: string;
}

/**
 * The step of a rebase: `start` fetches and rebases, `continue` marks the resolved files and continues (AC-316.2).
 * `check` only fetches and tells if the default branch moved, for a part that has no pull request yet (the arc `AI_REVIEW` to `REBASING`).
 */
export interface RebaseAction {
  kind: 'rebase';
  storyKey: string;
  part: number;
  step: 'start' | 'continue' | 'check';
  round: number;
}

export type PartAction =
  | SetPartStateAction
  | WritePlanFilesAction
  | AttachPlanAction
  | SetDependenciesAction
  | CloseSubtaskAction
  | CreateCheckoutAction
  | RemoveCheckoutAction
  | UpdateDeliveryAction
  | StopRunsAction;

export type DeliveryAction =
  | CommitPushAction
  | OpenOrUpdatePrAction
  | RequestReviewersAction
  | RequestBotReviewAction
  | ReplyThreadAction
  | PostPrCommentAction
  | RebaseAction;
