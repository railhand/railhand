import type { PullRequest, PullRequestInput, RepoRef } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import type { ApiPull } from './types.ts';

const MARK_READY = `mutation($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { id } }
}`;

/** Maps a REST pull request to the port type. */
export function toPullRequest(pull: ApiPull): PullRequest {
  return {
    number: pull.number,
    url: pull.html_url,
    state: pull.state === 'open' ? 'open' : 'closed',
    draft: pull.draft === true,
    title: pull.title,
    headBranch: pull.head.ref,
    baseBranch: pull.base.ref,
    headSha: pull.head.sha,
  };
}

/** Reads one pull request. */
export function getPull(client: GithubClient, repo: RepoRef, n: number): Promise<ApiPull> {
  return client.rest<ApiPull>('GET', `${repoPath(repo)}/pulls/${String(n)}`);
}

/** The open pull request whose head is `<owner>:<branch>` (AC-1204.1). */
export async function findPullRequest(client: GithubClient, repo: RepoRef, branch: string): Promise<PullRequest | undefined> {
  const query = new URLSearchParams({ head: `${repo.owner}:${branch}`, state: 'open', per_page: '100' });
  const pulls = await client.rest<ApiPull[]>('GET', `${repoPath(repo)}/pulls?${query.toString()}`);
  const match = pulls.find((pull) => pull.head.ref === branch);
  return match === undefined ? undefined : toPullRequest(match);
}

/**
 * Opens a draft pull request (AC-1204.2). The call is sent once. A 422 answer can mean that the pull request
 * of this branch exists already (a repeated call), so the open pull request of the branch is the result then.
 */
export async function openDraftPullRequest(client: GithubClient, repo: RepoRef, input: PullRequestInput): Promise<PullRequest> {
  const body = { title: input.title, body: input.body, head: input.head, base: input.base, draft: true };
  try {
    return toPullRequest(await client.rest<ApiPull>('POST', `${repoPath(repo)}/pulls`, body, 0));
  } catch (error) {
    const existing = client.statusOf(error) === 422 ? await findPullRequest(client, repo, input.head) : undefined;
    if (existing === undefined) throw error;
    return existing;
  }
}

/** Changes title, body or base branch (the head branch cannot change). */
export async function updatePullRequest(client: GithubClient, repo: RepoRef, n: number, input: Partial<PullRequestInput>): Promise<void> {
  const body: Record<string, string> = {};
  if (input.title !== undefined) body.title = input.title;
  if (input.body !== undefined) body.body = input.body;
  if (input.base !== undefined) body.base = input.base;
  if (Object.keys(body).length === 0) return;
  await client.rest('PATCH', `${repoPath(repo)}/pulls/${String(n)}`, body);
}

/** Takes the draft state away with the GraphQL mutation (AC-1204.2). Does nothing when it is not a draft. */
export async function markReady(client: GithubClient, repo: RepoRef, n: number): Promise<void> {
  const pull = await getPull(client, repo, n);
  if (pull.draft !== true) return;
  if (pull.node_id === undefined) throw client.ctx.error('permanent', `Pull request ${String(n)} has no node ID.`);
  await client.graphql(MARK_READY, { id: pull.node_id });
}

/** Adds labels (AC-1204.4). Adding a label twice keeps one label. */
export async function addLabels(client: GithubClient, repo: RepoRef, n: number, labels: string[]): Promise<void> {
  if (labels.length === 0) return;
  await client.rest('POST', `${repoPath(repo)}/issues/${String(n)}/labels`, { labels });
}
