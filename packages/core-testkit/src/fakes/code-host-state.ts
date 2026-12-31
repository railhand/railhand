import type { CheckRun, CodeSearchHit, PullRequestDetails, Review, ReviewInput, ReviewThread } from '@railhand/core-api';

/** One pull request of `FakeCodeHost` with everything that a person or a bot can add to it. */
export interface FakePullRequest {
  details: PullRequestDetails;
  threads: ReviewThread[];
  botReviews: Review[];
  reviews: ReviewInput[];
  /** The `reviews` as the port shows them, with ID, author and time. */
  postedReviews: Review[];
  reviewers: { users: string[]; teams: string[] }[];
  botReviewRequests: number;
}

/** All facts of a `FakeCodeHost` that change. It is plain data, so a store can save it as JSON. */
export interface FakeCodeHostState {
  threadCounter: number;
  /** By `owner/name`, then by the number of the pull request. */
  repos: Record<string, Record<string, FakePullRequest>>;
  /** Checks by commit SHA. */
  checks: Record<string, CheckRun[]>;
  /** Log texts by check ID. */
  checkLogs: Record<string, string>;
  searchHits: CodeSearchHit[];
}

/** A state without pull requests. */
export function emptyCodeHostState(): FakeCodeHostState {
  return { threadCounter: 0, repos: {}, checks: {}, checkLogs: {}, searchHits: [] };
}

/** Where a `FakeCodeHost` keeps its state. A store can save it, so that another process or another instance sees it. */
export interface FakeCodeHostStore {
  /** The state now. The caller does not change it. */
  read(): FakeCodeHostState;
  /** Runs `change` on the state and keeps what it changed. It is one step, so `change` cannot wait. */
  update<T>(change: (state: FakeCodeHostState) => T): T;
}

/** The default store: the state lives in the memory of the instance. */
export function memoryCodeHostStore(): FakeCodeHostStore {
  const state = emptyCodeHostState();
  return { read: () => state, update: (change) => change(state) };
}
