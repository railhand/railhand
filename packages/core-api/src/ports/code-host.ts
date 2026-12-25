import type { RepoRef } from '../domain.ts';

/** Facts about a repository. */
export interface RepoInfo {
  defaultBranch: string;
  /** The clone URL without credentials. */
  cloneUrl: string;
  /** Names of the required status checks (branch protection and rules). */
  requiredChecks: string[];
  /** True when the branch must be up to date before a merge. */
  requireUpToDate: boolean;
}

/** What the orchestrator sends to open or change a pull request. */
export interface PullRequestInput {
  title: string;
  body: string;
  /** The branch with the changes. */
  head: string;
  /** The branch to merge into. */
  base: string;
}

export type PullRequestState = 'open' | 'closed';

/** A pull request in short. */
export interface PullRequest {
  number: number;
  url: string;
  state: PullRequestState;
  draft: boolean;
  title: string;
  headBranch: string;
  baseBranch: string;
  headSha: string;
}

/** One changed file of a pull request. `patch` is missing for binary and very large files. */
export interface PrFile {
  path: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  patch?: string;
  additions: number;
  deletions: number;
  previousPath?: string;
}

/** One commit of a pull request. */
export interface PrCommit {
  sha: string;
  message: string;
  author?: string;
}

/** A pull request with all details. */
export interface PullRequestDetails extends PullRequest {
  /** True after a merge. A merged pull request has the state `closed`. */
  merged: boolean;
  /** False when the branch has a conflict with the base. */
  mergeable: boolean;
  /** True when the branch is behind the base. */
  behind: boolean;
  /** The raw merge state of the host, for example `dirty` or `behind`. */
  mergeableState: string;
  body: string;
  labels: string[];
  /**
   * `owner/name` of the repository that holds the head branch, when the host says it. An empty text means the repository is gone.
   * It differs from the repository of the pull request for a fork.
   */
  headRepo?: string;
  /** All changed files, all pages. */
  files: PrFile[];
  commits: PrCommit[];
}

/** One review on a pull request. */
export interface Review {
  id: string;
  /** The login of the author. */
  author: string;
  /** UTC time. */
  submittedAt: string;
  state: string;
  body: string;
  url?: string;
}

export type CheckStatus = 'queued' | 'in_progress' | 'completed';
export type CheckConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'skipped'
  | 'timed_out'
  | 'action_required'
  | 'stale';

/** A check run or a commit status of one commit. */
export interface CheckRun {
  id: string;
  name: string;
  status: CheckStatus;
  /** Set when `status` is `completed`. */
  conclusion?: CheckConclusion;
  url?: string;
  /** `check-run` for GitHub Actions style checks, `status` for commit statuses. */
  source: 'check-run' | 'status';
}

export type AuthorType = 'Bot' | 'User';

/** One comment in a review thread. */
export interface ThreadComment {
  id: string;
  author: string;
  authorType: AuthorType;
  body: string;
  /** UTC time. */
  createdAt: string;
}

/** A review thread on a pull request. */
export interface ReviewThread {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path?: string;
  line?: number;
  /** The author type of the first comment. */
  authorType: AuthorType;
  comments: ThreadComment[];
}

/** One inline comment of a review. */
export interface ReviewComment {
  path: string;
  line: number;
  body: string;
}

/** A review to create. The event is always `COMMENT`. */
export interface ReviewInput {
  body: string;
  comments: ReviewComment[];
  /** The head SHA that the comments belong to. */
  commitSha?: string;
}

/** A hit of a code search. */
export interface CodeSearchHit {
  repo: RepoRef;
  path: string;
}

/** The code host: repositories, pull requests, checks and review threads. */
export interface CodeHost {
  readonly hostId: string;
  repoInfo(repo: RepoRef): Promise<RepoInfo>;
  gitAuthEnv(repo: RepoRef): Promise<Record<string, string>>;
  findPullRequest(repo: RepoRef, branch: string): Promise<PullRequest | undefined>;
  openDraftPullRequest(repo: RepoRef, input: PullRequestInput): Promise<PullRequest>;
  updatePullRequest(repo: RepoRef, n: number, input: Partial<PullRequestInput>): Promise<void>;
  markReady(repo: RepoRef, n: number): Promise<void>;
  requestReviewers(repo: RepoRef, n: number, users: string[], teams: string[]): Promise<void>;
  requestBotReview(repo: RepoRef, n: number): Promise<'requested' | 'disabled'>;
  latestBotReview(repo: RepoRef, n: number, afterIso: string): Promise<Review | undefined>;
  /**
   * All submitted reviews of a pull request, oldest first, with their bodies. A caller uses it to look for a hidden marker
   * before it posts a review. A review that is not submitted yet (pending) is not listed.
   */
  listReviews(repo: RepoRef, n: number): Promise<Review[]>;
  readPullRequest(repo: RepoRef, n: number): Promise<PullRequestDetails>;
  listChecks(repo: RepoRef, sha: string): Promise<CheckRun[]>;
  readCheckLog(repo: RepoRef, check: CheckRun, maxLines: number): Promise<string>;
  listReviewThreads(repo: RepoRef, n: number): Promise<ReviewThread[]>;
  replyToThread(repo: RepoRef, n: number, threadId: string, body: string): Promise<void>;
  resolveThread(repo: RepoRef, threadId: string): Promise<void>;
  createReview(repo: RepoRef, n: number, review: ReviewInput): Promise<{ url: string }>;
  addLabels(repo: RepoRef, n: number, labels: string[]): Promise<void>;
  searchCode(query: string): Promise<CodeSearchHit[]>;
  parsePullRequestUrl(url: string): { repo: RepoRef; number: number } | undefined;
  /**
   * Reads `https://<web host>/<owner>/<name>` (an optional `.git` and an optional last `/` are allowed) for the web host of
   * this adapter. It returns `undefined` for any other text.
   */
  parseRepositoryUrl(url: string): RepoRef | undefined;
}

/** Hints for the search of a related repository. */
export interface RepoHints {
  /** The folder of the target repository. The locator searches its parent folder first. */
  targetPath?: string;
  /** The repository as `host:owner/name`, for example from `repositories.catalog`. */
  catalogRef?: string;
  /** The host to search first. */
  hostId?: string;
}

/** A related repository that was found. */
export interface LocatedRepo {
  name: string;
  /** The folder to read. */
  path: string;
  repo?: RepoRef;
  /** `local` is a repository of the user, `clone` is a shallow clone in the managed clone root. */
  origin: 'local' | 'clone';
  defaultBranch?: string;
  /**
   * True when the folder is the checkout of the user and must not be read from disk.
   * Read its files with `RepoLocator.readFile`, and read its file list from `origin/<defaultBranch>`.
   */
  readFromRemote?: boolean;
}

/** Finds the folder of a related repository by its name. */
export interface RepoLocator {
  locate(name: string, hints: RepoHints): Promise<LocatedRepo | undefined>;
  /**
   * Reads one text file of a located repository. It is safe by contract: a link or a special file is refused,
   * and the file must be inside the repository. It rejects when the file does not exist.
   */
  readFile(located: LocatedRepo, path: string): Promise<string>;
}
