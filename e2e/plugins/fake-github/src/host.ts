import { createHash } from 'node:crypto';
import { formatRepoRef, OrchError } from '@railhand/core-api';
import type { CheckRun, Clock, CodeHost, CodeSearchHit, PullRequest, PullRequestDetails, PullRequestInput, RepoInfo, RepoRef, Review, ReviewInput, ReviewThread } from '@railhand/core-api';
import { branchSha } from '@railhand/core-testkit';
import { prsOf, readState, updateState } from './state.ts';
import type { HostState, StoredPr } from './state.ts';

/** What `FileCodeHost` needs. */
export interface FileCodeHostOptions {
  hostId: string;
  /** `<workDir>/modules/fake-github/state.json`. */
  stateFile: string;
  /** The bare repository of each repository, by `owner/name`. */
  remotes: Record<string, string>;
  clock: Clock;
  defaultBranch?: string;
  /** The start of PR URLs. */
  baseUrl?: string;
  /** False makes `requestBotReview` answer `disabled`. */
  botReview?: boolean;
}

const SYSTEM = 'fake-github';

function notFound(what: string): OrchError {
  return new OrchError('permanent', `${what} does not exist`, { system: SYSTEM, httpStatus: 404 });
}

function summary(details: PullRequestDetails): PullRequest {
  const { number, url, state, draft, title, headBranch, baseBranch, headSha } = details;
  return { number, url, state, draft, title, headBranch, baseBranch, headSha };
}

/**
 * A `CodeHost` that works like `FakeCodeHost` of core-testkit, but keeps pull requests, threads and reviews in a JSON file
 * (test-strategy section 3). The code lives in a real bare repository. A new process, or a person who edits the file
 * between two runs, sees the same state, so the state survives a kill.
 */
export class FileCodeHost implements CodeHost {
  readonly hostId: string;
  readonly #options: FileCodeHostOptions;
  readonly #baseUrl: string;

  constructor(options: FileCodeHostOptions) {
    this.#options = options;
    this.hostId = options.hostId;
    this.#baseUrl = (options.baseUrl ?? 'https://github.yourcompany.example').replace(/\/$/, '');
  }

  repoInfo(repo: RepoRef): Promise<RepoInfo> {
    const bare = this.#bare(repo);
    return Promise.resolve({ defaultBranch: this.#options.defaultBranch ?? 'main', cloneUrl: bare, requiredChecks: [], requireUpToDate: false });
  }

  gitAuthEnv(repo: RepoRef): Promise<Record<string, string>> {
    this.#bare(repo);
    return Promise.resolve({ GIT_TERMINAL_PROMPT: '0' });
  }

  findPullRequest(repo: RepoRef, branch: string): Promise<PullRequest | undefined> {
    return this.#query((state) => {
      const found = prsOf(state, key(repo)).filter((stored) => stored.details.headBranch === branch);
      const best = found.find((stored) => stored.details.state === 'open') ?? found.at(-1);
      return best === undefined ? undefined : summary(best.details);
    });
  }

  async openDraftPullRequest(repo: RepoRef, input: PullRequestInput): Promise<PullRequest> {
    const headSha = (await branchSha(this.#bare(repo), input.head)) ?? createHash('sha1').update(`${formatRepoRef(repo)}:${input.head}`).digest('hex');
    return this.#change((state) => {
      const all = prsOf(state, key(repo));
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
      (state.repos[key(repo)] ??= {})[String(number)] = { details, threads: [], botReviews: [], reviews: [], postedReviews: [], reviewers: [], botReviewRequests: 0 };
      return summary(details);
    });
  }

  updatePullRequest(repo: RepoRef, n: number, input: Partial<PullRequestInput>): Promise<void> {
    return this.#change((state) => {
      const details = pr(state, repo, n).details;
      if (input.title !== undefined) details.title = input.title;
      if (input.body !== undefined) details.body = input.body;
      if (input.base !== undefined) details.baseBranch = input.base;
      if (input.head !== undefined) details.headBranch = input.head;
    });
  }

  markReady(repo: RepoRef, n: number): Promise<void> {
    return this.#change((state) => {
      pr(state, repo, n).details.draft = false;
    });
  }

  requestReviewers(repo: RepoRef, n: number, users: string[], teams: string[]): Promise<void> {
    return this.#change((state) => {
      pr(state, repo, n).reviewers.push({ users, teams });
    });
  }

  requestBotReview(repo: RepoRef, n: number): Promise<'requested' | 'disabled'> {
    return this.#change((state) => {
      const stored = pr(state, repo, n);
      if (this.#options.botReview === false) return 'disabled';
      stored.botReviewRequests += 1;
      return 'requested';
    });
  }

  latestBotReview(repo: RepoRef, n: number, afterIso: string): Promise<Review | undefined> {
    return this.#query((state) => pr(state, repo, n).botReviews.filter((review) => review.submittedAt > afterIso).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)).at(-1));
  }

  listReviews(repo: RepoRef, n: number): Promise<Review[]> {
    return this.#query((state) => {
      const stored = pr(state, repo, n);
      return structuredClone([...stored.botReviews, ...stored.postedReviews]);
    });
  }

  async readPullRequest(repo: RepoRef, n: number): Promise<PullRequestDetails> {
    const branch = await this.#query((state) => pr(state, repo, n).details.headBranch);
    const tip = await branchSha(this.#bare(repo), branch);
    return this.#change((state) => {
      const details = pr(state, repo, n).details;
      if (tip !== undefined) details.headSha = tip;
      return structuredClone(details);
    });
  }

  listChecks(_repo: RepoRef, sha: string): Promise<CheckRun[]> {
    return this.#query((state) => structuredClone(state.checks[sha] ?? []));
  }

  readCheckLog(): Promise<string> {
    return Promise.resolve('');
  }

  listReviewThreads(repo: RepoRef, n: number): Promise<ReviewThread[]> {
    return this.#query((state) => structuredClone(pr(state, repo, n).threads));
  }

  replyToThread(repo: RepoRef, n: number, threadId: string, body: string): Promise<void> {
    const createdAt = this.#options.clock.now().toISOString();
    return this.#change((state) => {
      const thread = pr(state, repo, n).threads.find((entry) => entry.id === threadId);
      if (thread === undefined) throw notFound(`Review thread ${threadId}`);
      thread.comments.push({ id: `${threadId}-r${String(thread.comments.length + 1)}`, author: 'orchestrator', authorType: 'User', body, createdAt });
    });
  }

  resolveThread(repo: RepoRef, threadId: string): Promise<void> {
    return this.#change((state) => {
      const thread = prsOf(state, key(repo)).flatMap((stored) => stored.threads).find((entry) => entry.id === threadId);
      if (thread === undefined) throw notFound(`Review thread ${threadId}`);
      thread.isResolved = true;
    });
  }

  createReview(repo: RepoRef, n: number, review: ReviewInput): Promise<{ url: string }> {
    return this.#change((state) => {
      const stored = pr(state, repo, n);
      stored.reviews.push(structuredClone(review));
      stored.postedReviews.push({
        id: `review-${String(stored.reviews.length)}`,
        author: 'railhand',
        submittedAt: this.#options.clock.now().toISOString(),
        state: 'COMMENTED',
        body: review.body,
      });
      return { url: `${stored.details.url}#review-${String(stored.reviews.length)}` };
    });
  }

  addLabels(repo: RepoRef, n: number, labels: string[]): Promise<void> {
    return this.#change((state) => {
      const details = pr(state, repo, n).details;
      for (const label of labels) if (!details.labels.includes(label)) details.labels.push(label);
    });
  }

  searchCode(): Promise<CodeSearchHit[]> {
    return Promise.resolve([]);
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

  #bare(repo: RepoRef): string {
    const bare = this.#options.remotes[key(repo)];
    if (bare === undefined || repo.hostId !== this.hostId) throw notFound(`Repository ${formatRepoRef(repo)}`);
    return bare;
  }

  /** Reads the state file and runs the function. A thrown error becomes a rejected call. The file is not written. */
  #query<T>(fn: (state: HostState) => T): Promise<T> {
    try {
      return Promise.resolve(fn(readState(this.#options.stateFile)));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** Reads, changes and writes the state in one step. */
  #change<T>(fn: (state: HostState) => T): Promise<T> {
    try {
      return Promise.resolve(updateState(this.#options.stateFile, fn));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

function key(repo: RepoRef): string {
  return `${repo.owner}/${repo.name}`;
}

function pr(state: HostState, repo: RepoRef, n: number): StoredPr {
  const stored = state.repos[key(repo)]?.[String(n)];
  if (stored === undefined) throw notFound(`Pull request ${formatRepoRef(repo)}#${String(n)}`);
  return stored;
}
