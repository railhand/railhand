import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { formatRepoRef, OrchError } from '@railhand/core-api';
import type {
  CheckRun,
  Clock,
  CodeHost,
  CodeSearchHit,
  PrCommit,
  PrFile,
  PullRequest,
  PullRequestDetails,
  PullRequestInput,
  RepoInfo,
  RepoRef,
  Review,
  ReviewInput,
  ReviewThread,
} from '@railhand/core-api';
import { attempt } from '../util/attempt.ts';
import { CallLog } from '../util/call-log.ts';
import { DEFAULT_START_TIME, fixedClock } from '../util/clock.ts';
import { branchSha, initBareRepo, listBranches } from './bare-repo.ts';
import { memoryCodeHostStore } from './code-host-state.ts';
import type { FakeCodeHostState, FakeCodeHostStore, FakePullRequest } from './code-host-state.ts';

/** Options of `FakeCodeHost.create`. */
export interface FakeCodeHostOptions {
  /** A folder for the bare repositories. */
  dir: string;
  /** The repositories. Default: one repository `yourcompany/sample`. */
  repos?: RepoRef[];
  hostId?: string;
  defaultBranch?: string;
  /** The start of PR URLs. Default `https://github.yourcompany.example`. */
  baseUrl?: string;
  /** False makes `requestBotReview` answer `disabled`. */
  botReview?: boolean;
  /** Default: a `fixedClock` that does not move. A test calls `advance` to make time pass. */
  clock?: Clock;
}

/** What a subclass gives to the constructor. It adds its repositories with `useRepository`. */
export interface FakeCodeHostSettings extends Omit<FakeCodeHostOptions, 'dir' | 'repos'> {
  /** Default: the memory of the instance. */
  store?: FakeCodeHostStore;
}

/** The state that a test can set on a pull request with `setPullRequest`. */
export interface PullRequestPatch {
  state?: 'open' | 'closed';
  merged?: boolean;
  mergeable?: boolean;
  behind?: boolean;
  mergeableState?: string;
  draft?: boolean;
  headSha?: string;
}

interface StoredRepo {
  info: RepoInfo;
  bare: string;
}

const SYSTEM = 'fake-code-host';

function notFound(what: string): OrchError {
  return new OrchError('permanent', `${what} does not exist`, { system: SYSTEM, httpStatus: 404 });
}

function fakeSha(text: string): string {
  return createHash('sha1').update(text).digest('hex');
}

/** The key of a repository in the state. */
function keyOf(repo: RepoRef): string {
  return `${repo.owner}/${repo.name}`;
}

/** The pull requests of a repository in the order of their numbers. */
function prsOf(state: FakeCodeHostState, repo: RepoRef): FakePullRequest[] {
  return Object.values(state.repos[keyOf(repo)] ?? {}).sort((a, b) => a.details.number - b.details.number);
}

/**
 * A `CodeHost` with a real local bare git repository for each repository.
 * The orchestrator can push part branches to `repoInfo(...).cloneUrl`. Pull requests, checks, threads and reviews
 * are in memory, or in the store of a subclass. A test plays the person and the bot with the helper methods.
 */
export class FakeCodeHost implements CodeHost {
  readonly calls = new CallLog();
  readonly hostId: string;
  readonly #repos = new Map<string, StoredRepo>();
  readonly #baseUrl: string;
  readonly #defaultBranch: string;
  readonly #botReview: boolean;
  readonly #clock: Clock;
  readonly #store: FakeCodeHostStore;

  protected constructor(settings: FakeCodeHostSettings) {
    this.hostId = settings.hostId ?? 'fake-github';
    this.#baseUrl = (settings.baseUrl ?? 'https://github.yourcompany.example').replace(/\/$/, '');
    this.#defaultBranch = settings.defaultBranch ?? 'main';
    this.#botReview = settings.botReview ?? true;
    this.#clock = settings.clock ?? fixedClock(DEFAULT_START_TIME);
    this.#store = settings.store ?? memoryCodeHostStore();
  }

  /** Serves a repository whose bare repository already exists. */
  protected useRepository(ref: RepoRef, bare: string): void {
    const info: RepoInfo = { defaultBranch: this.#defaultBranch, cloneUrl: bare, requiredChecks: [], requireUpToDate: false };
    this.#repos.set(formatRepoRef(ref), { info, bare });
  }

  /** Makes the fake and the bare repositories. */
  static async create(options: FakeCodeHostOptions): Promise<FakeCodeHost> {
    const host = new this(options);
    const refs = options.repos ?? [{ hostId: host.hostId, owner: 'yourcompany', name: 'sample' }];
    for (const ref of refs) {
      const bare = join(options.dir, ref.owner, `${ref.name}.git`);
      await initBareRepo(bare, host.#defaultBranch);
      host.useRepository(ref, bare);
    }
    return host;
  }

  // Helpers for tests.

  /** The path of the bare repository. The same value as `cloneUrl`. */
  bareRepoPath(repo: RepoRef): string {
    return this.#repo(repo).bare;
  }

  /** The names of the branches that were pushed to the repository. */
  branches(repo: RepoRef): Promise<string[]> {
    return listBranches(this.#repo(repo).bare);
  }

  /** The commit of a branch in the bare repository. */
  branchTip(repo: RepoRef, branch: string): Promise<string | undefined> {
    return branchSha(this.#repo(repo).bare, branch);
  }

  /** Changes the facts of a pull request. */
  setPullRequest(repo: RepoRef, n: number, patch: PullRequestPatch): void {
    this.#store.update((state) => {
      const details = this.#pr(state, repo, n).details;
      if (patch.state !== undefined) details.state = patch.state;
      if (patch.merged !== undefined) details.merged = patch.merged;
      if (patch.mergeable !== undefined) details.mergeable = patch.mergeable;
      if (patch.behind !== undefined) details.behind = patch.behind;
      if (patch.mergeableState !== undefined) details.mergeableState = patch.mergeableState;
      if (patch.draft !== undefined) details.draft = patch.draft;
      if (patch.headSha !== undefined) details.headSha = patch.headSha;
    });
  }

  /** Sets the changed files and commits that `readPullRequest` returns. */
  setPullRequestContent(repo: RepoRef, n: number, content: { files?: PrFile[]; commits?: PrCommit[] }): void {
    this.#store.update((state) => {
      const details = this.#pr(state, repo, n).details;
      if (content.files !== undefined) details.files = content.files;
      if (content.commits !== undefined) details.commits = content.commits;
    });
  }

  /** Sets the checks of a commit. */
  setChecks(sha: string, checks: CheckRun[]): void {
    this.#store.update((state) => {
      state.checks[sha] = checks;
    });
  }

  /** Sets the log text of a check by its ID. */
  setCheckLog(checkId: string, text: string): void {
    this.#store.update((state) => {
      state.checkLogs[checkId] = text;
    });
  }

  /** Adds a review thread. Its ID is made when it is empty. */
  addThread(repo: RepoRef, n: number, thread: Omit<ReviewThread, 'id'> & { id?: string }): ReviewThread {
    return this.#store.update((state) => {
      state.threadCounter += 1;
      const full: ReviewThread = { ...thread, id: thread.id ?? `thread-${String(state.threadCounter)}` };
      this.#pr(state, repo, n).threads.push(full);
      return full;
    });
  }

  /** Adds a review of the bot (for `latestBotReview`). */
  addBotReview(repo: RepoRef, n: number, review: Review): void {
    this.#store.update((state) => {
      this.#pr(state, repo, n).botReviews.push(review);
    });
  }

  /** Sets the hits that `searchCode` returns. */
  setSearchHits(hits: CodeSearchHit[]): void {
    this.#store.update((state) => {
      state.searchHits = hits;
    });
  }

  /** The reviews that `createReview` got for a pull request. */
  createdReviews(repo: RepoRef, n: number): ReviewInput[] {
    return [...this.#pr(this.#store.read(), repo, n).reviews];
  }

  /** The reviewer requests for a pull request. */
  reviewerRequests(repo: RepoRef, n: number): { users: string[]; teams: string[] }[] {
    return [...this.#pr(this.#store.read(), repo, n).reviewers];
  }

  /** How often a bot review was requested for a pull request. */
  botReviewRequests(repo: RepoRef, n: number): number {
    return this.#pr(this.#store.read(), repo, n).botReviewRequests;
  }

  /** All pull requests of a repository, in the order of their numbers. */
  pullRequests(repo: RepoRef): PullRequestDetails[] {
    this.#repo(repo);
    return prsOf(this.#store.read(), repo).map((stored) => structuredClone(stored.details));
  }

  // The port.

  repoInfo(repo: RepoRef): Promise<RepoInfo> {
    this.calls.record('repoInfo', repo);
    return attempt(() => ({ ...this.#repo(repo).info }));
  }

  gitAuthEnv(repo: RepoRef): Promise<Record<string, string>> {
    this.calls.record('gitAuthEnv', repo);
    return attempt(() => {
      this.#repo(repo);
      return { GIT_TERMINAL_PROMPT: '0' };
    });
  }

  findPullRequest(repo: RepoRef, branch: string): Promise<PullRequest | undefined> {
    this.calls.record('findPullRequest', repo, branch);
    return attempt(() => {
      this.#repo(repo);
      const found = prsOf(this.#store.read(), repo).filter((stored) => stored.details.headBranch === branch);
      const best = found.find((stored) => stored.details.state === 'open') ?? found.at(-1);
      return best === undefined ? undefined : toSummary(best.details);
    });
  }

  openDraftPullRequest(repo: RepoRef, input: PullRequestInput): Promise<PullRequest> {
    this.calls.record('openDraftPullRequest', repo, input);
    return attempt(async () => {
      const headSha = (await branchSha(this.#repo(repo).bare, input.head)) ?? fakeSha(`${formatRepoRef(repo)}:${input.head}`);
      // One `update` for the check and the new entry, so calls at the same time cannot get the same number.
      return this.#store.update((state) => this.#addPullRequest(state, repo, input, headSha));
    });
  }

  updatePullRequest(repo: RepoRef, n: number, input: Partial<PullRequestInput>): Promise<void> {
    this.calls.record('updatePullRequest', repo, n, input);
    return this.#change((state) => {
      const details = this.#pr(state, repo, n).details;
      if (input.title !== undefined) details.title = input.title;
      if (input.body !== undefined) details.body = input.body;
      if (input.base !== undefined) details.baseBranch = input.base;
      if (input.head !== undefined) details.headBranch = input.head;
    });
  }

  markReady(repo: RepoRef, n: number): Promise<void> {
    this.calls.record('markReady', repo, n);
    return this.#change((state) => {
      this.#pr(state, repo, n).details.draft = false;
    });
  }

  requestReviewers(repo: RepoRef, n: number, users: string[], teams: string[]): Promise<void> {
    this.calls.record('requestReviewers', repo, n, users, teams);
    return this.#change((state) => {
      this.#pr(state, repo, n).reviewers.push({ users, teams });
    });
  }

  requestBotReview(repo: RepoRef, n: number): Promise<'requested' | 'disabled'> {
    this.calls.record('requestBotReview', repo, n);
    return this.#change((state) => {
      const stored = this.#pr(state, repo, n);
      if (!this.#botReview) return 'disabled';
      stored.botReviewRequests += 1;
      return 'requested';
    });
  }

  latestBotReview(repo: RepoRef, n: number, afterIso: string): Promise<Review | undefined> {
    this.calls.record('latestBotReview', repo, n, afterIso);
    return attempt(() => {
      // Times are compared as times, not as texts: GitHub times have no milliseconds, the times of the engine have them.
      const after = Date.parse(afterIso);
      const newer = this.#pr(this.#store.read(), repo, n).botReviews.filter((review) => Date.parse(review.submittedAt) > after);
      return newer.sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt)).at(-1);
    });
  }

  listReviews(repo: RepoRef, n: number): Promise<Review[]> {
    this.calls.record('listReviews', repo, n);
    return attempt(() => {
      const stored = this.#pr(this.#store.read(), repo, n);
      return structuredClone([...stored.botReviews, ...stored.postedReviews]);
    });
  }

  readPullRequest(repo: RepoRef, n: number): Promise<PullRequestDetails> {
    this.calls.record('readPullRequest', repo, n);
    return attempt(async () => {
      const { bare } = this.#repo(repo);
      const tip = await branchSha(bare, this.#pr(this.#store.read(), repo, n).details.headBranch);
      return this.#store.update((state) => {
        const details = this.#pr(state, repo, n).details;
        if (tip !== undefined) details.headSha = tip;
        return structuredClone(details);
      });
    });
  }

  listChecks(repo: RepoRef, sha: string): Promise<CheckRun[]> {
    this.calls.record('listChecks', repo, sha);
    return attempt(() => structuredClone(this.#store.read().checks[sha] ?? []));
  }

  readCheckLog(repo: RepoRef, check: CheckRun, maxLines: number): Promise<string> {
    this.calls.record('readCheckLog', repo, check, maxLines);
    // `slice(-0)` would give the whole log, so a limit of 0 is handled here.
    return attempt(() => (maxLines <= 0 ? '' : (this.#store.read().checkLogs[check.id] ?? '').split('\n').slice(-maxLines).join('\n')));
  }

  listReviewThreads(repo: RepoRef, n: number): Promise<ReviewThread[]> {
    this.calls.record('listReviewThreads', repo, n);
    return attempt(() => structuredClone(this.#pr(this.#store.read(), repo, n).threads));
  }

  replyToThread(repo: RepoRef, n: number, threadId: string, body: string): Promise<void> {
    this.calls.record('replyToThread', repo, n, threadId, body);
    return this.#change((state) => {
      const thread = this.#thread(state, repo, threadId, n);
      thread.comments.push({ id: `${threadId}-r${String(thread.comments.length + 1)}`, author: 'orchestrator', authorType: 'User', body, createdAt: this.#clock.now().toISOString() });
    });
  }

  resolveThread(repo: RepoRef, threadId: string): Promise<void> {
    this.calls.record('resolveThread', repo, threadId);
    return this.#change((state) => {
      this.#thread(state, repo, threadId).isResolved = true;
    });
  }

  createReview(repo: RepoRef, n: number, review: ReviewInput): Promise<{ url: string }> {
    this.calls.record('createReview', repo, n, review);
    return this.#change((state) => {
      const stored = this.#pr(state, repo, n);
      stored.reviews.push(structuredClone(review));
      stored.postedReviews.push({
        id: `review-${String(stored.reviews.length)}`,
        author: 'railhand',
        submittedAt: this.#clock.now().toISOString(),
        state: 'COMMENTED',
        body: review.body,
      });
      return { url: `${stored.details.url}#review-${String(stored.reviews.length)}` };
    });
  }

  addLabels(repo: RepoRef, n: number, labels: string[]): Promise<void> {
    this.calls.record('addLabels', repo, n, labels);
    return this.#change((state) => {
      const details = this.#pr(state, repo, n).details;
      for (const label of labels) if (!details.labels.includes(label)) details.labels.push(label);
    });
  }

  searchCode(query: string): Promise<CodeSearchHit[]> {
    this.calls.record('searchCode', query);
    return attempt(() => structuredClone(this.#store.read().searchHits));
  }

  parsePullRequestUrl(url: string): { repo: RepoRef; number: number } | undefined {
    if (!url.startsWith(`${this.#baseUrl}/`)) return undefined;
    const match = /^([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(url.slice(this.#baseUrl.length + 1));
    const [, owner, name, number] = match ?? [];
    if (owner === undefined || name === undefined || number === undefined) return undefined;
    return { repo: { hostId: this.hostId, owner, name }, number: Number(number) };
  }

  parseRepositoryUrl(url: string): RepoRef | undefined {
    if (!url.startsWith(`${this.#baseUrl}/`)) return undefined;
    const [, owner, name] = /^([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.slice(this.#baseUrl.length + 1)) ?? [];
    if (owner === undefined || name === undefined) return undefined;
    return { hostId: this.hostId, owner, name };
  }

  // Private.

  #repo(repo: RepoRef): StoredRepo {
    const stored = this.#repos.get(formatRepoRef(repo));
    if (stored === undefined) throw notFound(`Repository ${formatRepoRef(repo)}`);
    return stored;
  }

  /** A store change as a port call: an error of the change rejects the call. */
  #change<T>(change: (state: FakeCodeHostState) => T): Promise<T> {
    return attempt(() => this.#store.update(change));
  }

  #addPullRequest(state: FakeCodeHostState, repo: RepoRef, input: PullRequestInput, headSha: string): PullRequest {
    const all = prsOf(state, repo);
    if (all.some((pr) => pr.details.headBranch === input.head && pr.details.state === 'open')) {
      throw new OrchError('permanent', `A pull request for ${input.head} already exists`, { system: SYSTEM, httpStatus: 422 });
    }
    const number = all.length + 1;
    const details: PullRequestDetails = {
      number,
      url: `${this.#baseUrl}/${repo.owner}/${repo.name}/pull/${String(number)}`,
      state: 'open',
      draft: true,
      title: input.title,
      headBranch: input.head,
      baseBranch: input.base,
      headSha,
      merged: false,
      mergeable: true,
      behind: false,
      mergeableState: 'clean',
      body: input.body,
      labels: [],
      files: [],
      commits: [],
    };
    (state.repos[keyOf(repo)] ??= {})[String(number)] = { details, threads: [], botReviews: [], reviews: [], postedReviews: [], reviewers: [], botReviewRequests: 0 };
    return toSummary(details);
  }

  #pr(state: FakeCodeHostState, repo: RepoRef, n: number): FakePullRequest {
    this.#repo(repo);
    const stored = state.repos[keyOf(repo)]?.[String(n)];
    if (stored === undefined) throw notFound(`Pull request ${formatRepoRef(repo)}#${String(n)}`);
    return stored;
  }

  #thread(state: FakeCodeHostState, repo: RepoRef, threadId: string, n?: number): ReviewThread {
    this.#repo(repo);
    const prs = n === undefined ? prsOf(state, repo) : [this.#pr(state, repo, n)];
    const found = prs.flatMap((stored) => stored.threads).find((thread) => thread.id === threadId);
    if (found === undefined) throw notFound(`Review thread ${threadId}`);
    return found;
  }
}

function toSummary(details: PullRequestDetails): PullRequest {
  return {
    number: details.number,
    url: details.url,
    state: details.state,
    draft: details.draft,
    title: details.title,
    headBranch: details.headBranch,
    baseBranch: details.baseBranch,
    headSha: details.headSha,
  };
}
