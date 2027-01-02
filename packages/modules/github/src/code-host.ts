import type {
  CheckRun,
  CodeHost,
  CodeSearchHit,
  PullRequest,
  PullRequestDetails,
  PullRequestInput,
  RepoInfo,
  RepoRef,
  Review,
  ReviewInput,
  ReviewThread,
} from '@railhand/core-api';
import { gitAuthEnv } from './auth.ts';
import { latestBotReview, requestBotReview } from './bot-review.ts';
import { listChecks, readCheckLog, type KeptLogs } from './checks.ts';
import type { GithubClient } from './client.ts';
import type { CodeHostEntry } from './config.ts';
import * as pulls from './pulls.ts';
import { readPullRequest } from './pull-read.ts';
import { readRepoInfo } from './repo-info.ts';
import { requestReviewers } from './reviewers.ts';
import { createReview, listReviews } from './reviews.ts';
import { searchCode } from './search.ts';
import * as threads from './threads.ts';

/** How long `repoInfo` stays valid. The protection of a branch seldom changes, and the three reads cost three requests (AC-1203.2). */
const REPO_INFO_TTL_MS = 300_000;

const PULL_PATH = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/.*)?$/;
const REPO_PATH = /^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/;

/** One `CodeHost` for one `codeHosts[]` entry of type `github`. */
export class GithubCodeHost implements CodeHost {
  readonly hostId: string;
  private readonly client: GithubClient;
  private readonly entry: CodeHostEntry;
  private readonly repoInfos = new Map<string, { info: RepoInfo; readAt: number }>();
  private readonly logs: KeptLogs = new Map();

  constructor(client: GithubClient, entry: CodeHostEntry) {
    this.client = client;
    this.entry = entry;
    this.hostId = entry.id;
  }

  /** Reads the current user (AC-1202.4). A 401 or 403 is an `OrchError` of kind `permanent`. */
  async check(): Promise<string> {
    const who = await this.client.checkIdentity();
    return `${this.hostId}: authenticated as ${who.login ?? who.slug ?? 'unknown'} on ${this.client.site.webHost}`;
  }

  async repoInfo(repo: RepoRef): Promise<RepoInfo> {
    const key = `${repo.owner}/${repo.name}`;
    const now = this.client.ctx.clock.now().getTime();
    const kept = this.repoInfos.get(key);
    if (kept !== undefined && now - kept.readAt < REPO_INFO_TTL_MS) return kept.info;
    const info = await readRepoInfo(this.client, repo);
    this.repoInfos.set(key, { info, readAt: now });
    return info;
  }

  async gitAuthEnv(): Promise<Record<string, string>> {
    return gitAuthEnv(this.client.site, await this.client.tokens.token());
  }

  findPullRequest(repo: RepoRef, branch: string): Promise<PullRequest | undefined> {
    return pulls.findPullRequest(this.client, repo, branch);
  }

  openDraftPullRequest(repo: RepoRef, input: PullRequestInput): Promise<PullRequest> {
    return pulls.openDraftPullRequest(this.client, repo, input);
  }

  updatePullRequest(repo: RepoRef, n: number, input: Partial<PullRequestInput>): Promise<void> {
    return pulls.updatePullRequest(this.client, repo, n, input);
  }

  markReady(repo: RepoRef, n: number): Promise<void> {
    return pulls.markReady(this.client, repo, n);
  }

  requestReviewers(repo: RepoRef, n: number, users: string[], teams: string[]): Promise<void> {
    return requestReviewers(this.client, repo, n, users, teams, this.entry);
  }

  async requestBotReview(repo: RepoRef, n: number): Promise<'requested' | 'disabled'> {
    if (this.entry.botReviewer === 'none') return 'disabled';
    return requestBotReview(this.client, repo, n);
  }

  latestBotReview(repo: RepoRef, n: number, afterIso: string): Promise<Review | undefined> {
    return latestBotReview(this.client, repo, n, afterIso);
  }

  listReviews(repo: RepoRef, n: number): Promise<Review[]> {
    return listReviews(this.client, repo, n);
  }

  readPullRequest(repo: RepoRef, n: number): Promise<PullRequestDetails> {
    return readPullRequest(this.client, repo, n);
  }

  listChecks(repo: RepoRef, sha: string): Promise<CheckRun[]> {
    return listChecks(this.client, repo, sha);
  }

  readCheckLog(repo: RepoRef, check: CheckRun, maxLines: number): Promise<string> {
    return readCheckLog(this.client, repo, check, maxLines, this.logs);
  }

  listReviewThreads(repo: RepoRef, n: number): Promise<ReviewThread[]> {
    return threads.listReviewThreads(this.client, repo, n);
  }

  replyToThread(repo: RepoRef, n: number, threadId: string, body: string): Promise<void> {
    return threads.replyToThread(this.client, repo, n, threadId, body);
  }

  resolveThread(repo: RepoRef, threadId: string): Promise<void> {
    return threads.resolveThread(this.client, threadId);
  }

  createReview(repo: RepoRef, n: number, review: ReviewInput): Promise<{ url: string }> {
    return createReview(this.client, repo, n, review);
  }

  addLabels(repo: RepoRef, n: number, labels: string[]): Promise<void> {
    return pulls.addLabels(this.client, repo, n, labels);
  }

  searchCode(query: string): Promise<CodeSearchHit[]> {
    return searchCode(this.client, this.hostId, this.entry.orgs, query);
  }

  /** The path of an http or https URL on the web host of this entry, or `undefined` for another host or scheme. */
  #webPath(url: string): string | undefined {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
      return parsed.host.toLowerCase() === this.client.site.webHost.toLowerCase() ? parsed.pathname : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * True when this entry reads URLs of the owner (AC-1202.6). With `orgs`, these are its only owners, so several entries of one
   * web host each get the URLs of their own organization. GitHub ignores the case of an owner name.
   */
  #readsOwner(owner: string): boolean {
    const wanted = owner.toLowerCase();
    return this.entry.orgs.length === 0 || this.entry.orgs.some((org) => org.toLowerCase() === wanted);
  }

  /** Accepts `https://<web host>/<owner>/<name>/pull/<n>` of this host and of its owners only (AC-1201.2, AC-1202.6). */
  parsePullRequestUrl(url: string): { repo: RepoRef; number: number } | undefined {
    const match = PULL_PATH.exec(this.#webPath(url) ?? '');
    if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined || !this.#readsOwner(match[1])) return undefined;
    const number = Number(match[3]);
    if (!Number.isSafeInteger(number) || number < 1) return undefined;
    return { repo: { hostId: this.hostId, owner: match[1], name: match[2] }, number };
  }

  /** Accepts `https://<web host>/<owner>/<name>` with an optional `.git` and last `/` of this host and its owners only (AC-1201.3). */
  parseRepositoryUrl(url: string): RepoRef | undefined {
    const match = REPO_PATH.exec(this.#webPath(url) ?? '');
    if (match?.[1] === undefined || match[2] === undefined || match[2] === '.git' || !this.#readsOwner(match[1])) return undefined;
    return { hostId: this.hostId, owner: match[1], name: match[2] };
  }
}
