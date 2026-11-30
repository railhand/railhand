import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { PullRequestDetails, ReviewThread } from '@railhand/core-api';
import { runGit } from '@railhand/core-testkit';
import { prsOf, readState, updateState } from '../plugins/fake-github/src/state.ts';
import type { HostState, StoredPr } from '../plugins/fake-github/src/state.ts';
import type { E2eEnv } from './env.ts';

/** The state file of `fake-github` in the work folder (test-strategy section 3). */
export function stateFileOf(env: E2eEnv): string {
  return join(env.workDir, 'modules', 'fake-github', 'state.json');
}

/** The state of the fake code host. */
export function hostState(env: E2eEnv): HostState {
  return readState(stateFileOf(env));
}

/** The pull requests of the fixture repository in the order of their numbers. */
export function pullRequests(env: E2eEnv): StoredPr[] {
  return prsOf(hostState(env), env.repoKey);
}

/** One pull request. It throws when the number is unknown. */
export function pullRequest(env: E2eEnv, n: number): StoredPr {
  const found = pullRequests(env).find((pr) => pr.details.number === n);
  if (found === undefined) throw new Error(`The fake code host has no pull request ${String(n)}`);
  return found;
}

/**
 * The person merges a pull request: the bare repository gets the commits of the branch on its default branch (fast forward),
 * then the pull request is marked as merged and closed. The branch must be based on the default branch.
 */
export async function mergePullRequest(env: E2eEnv, n: number): Promise<void> {
  const details = pullRequest(env, n).details;
  const tip = (await runGit(['rev-parse', `refs/heads/${details.headBranch}`], { cwd: env.bare })).trim();
  await runGit(['merge-base', '--is-ancestor', 'refs/heads/main', tip], { cwd: env.bare });
  await runGit(['update-ref', 'refs/heads/main', tip], { cwd: env.bare });
  updateState(stateFileOf(env), (state) => {
    const stored = state.repos[env.repoKey]?.[String(n)];
    if (stored === undefined) throw new Error('unknown pull request');
    stored.details.merged = true;
    stored.details.state = 'closed';
  });
}

/** The person closes a pull request without a merge. */
export function closePullRequest(env: E2eEnv, n: number): void {
  updateState(stateFileOf(env), (state) => {
    const stored = state.repos[env.repoKey]?.[String(n)];
    if (stored !== undefined) stored.details.state = 'closed';
  });
}

/** What the bot says about a pull request. */
export interface BotAction {
  /** A comment thread, opened by the bot on the first request only. */
  thread?: { path: string; line: number; body: string };
}

/**
 * The bot (Copilot) answers each request for a bot review that it has not answered yet. A review is added with a time after
 * the request, and the first review of a pull request may open one thread. Returns the numbers of the pull requests that got a review.
 */
export function playBot(env: E2eEnv, make: (details: PullRequestDetails, count: number) => BotAction = () => ({})): number[] {
  const answered: number[] = [];
  updateState(stateFileOf(env), (state) => {
    for (const stored of prsOf(state, env.repoKey)) {
      if (stored.botReviews.length >= stored.botReviewRequests) continue;
      const count = stored.botReviews.length + 1;
      const action = make(stored.details, count);
      const time = new Date(Date.now() + 1000 * count).toISOString();
      stored.botReviews.push({ id: `bot-review-${String(count)}`, author: 'copilot-pull-request-reviewer[bot]', submittedAt: time, state: 'COMMENTED', body: 'Reviewed.' });
      if (action.thread !== undefined) {
        state.threadCounter += 1;
        const thread: ReviewThread = {
          id: `thread-${String(state.threadCounter)}`,
          isResolved: false,
          isOutdated: false,
          path: action.thread.path,
          line: action.thread.line,
          authorType: 'Bot',
          comments: [{ id: `thread-${String(state.threadCounter)}-c1`, author: 'copilot-pull-request-reviewer[bot]', authorType: 'Bot', body: action.thread.body, createdAt: time }],
        };
        stored.threads.push(thread);
      }
      answered.push(details(stored).number);
    }
  });
  return answered;
}

function details(stored: StoredPr): PullRequestDetails {
  return stored.details;
}

/** The faults file of `fake-github` in the work folder. */
export function faultsFileOf(env: E2eEnv): string {
  return join(env.workDir, 'modules', 'fake-github', 'faults.json');
}

/** The next `count` calls of the fake code host fail with a transient error that has `Retry-After` of 1 second (TC-2204). */
export async function armFaults(env: E2eEnv, count: number): Promise<void> {
  await mkdir(dirname(faultsFileOf(env)), { recursive: true });
  await writeFile(faultsFileOf(env), `${JSON.stringify({ failNext: count, retryAfterMs: 1000 })}\n`);
}
