import type { RepoRef, Review } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import { getPull } from './pulls.ts';
import { submittedReviews, toReview } from './reviews.ts';
import type { ApiRequestedReviewers, ApiUser } from './types.ts';

/** The login of the Copilot review bot (AC-1207.1). */
export const COPILOT_BOT_LOGIN = 'copilot-pull-request-reviewer[bot]';
/**
 * The logins that GitHub shows for this bot: `Copilot` in the list of requested reviewers, and the login above in
 * the reviews. A login that only starts with the same text can belong to another account.
 */
const COPILOT_LOGINS = new Set(['Copilot', COPILOT_BOT_LOGIN]);

const REQUEST_BY_LOGIN = `mutation($id: ID!, $bots: [String!]) {
  requestReviewsByLogin(input: { pullRequestId: $id, botLogins: $bots, union: true }) { pullRequest { id } }
}`;

/** True only for a known login of the Copilot bot on an account of the type `Bot` (AC-1207.1, AC-1207.2). */
function isCopilot(user: ApiUser | null | undefined): boolean {
  return user?.type === 'Bot' && COPILOT_LOGINS.has(user.login);
}

function hasBot(reviewers: ApiRequestedReviewers): boolean {
  return (reviewers.users ?? []).some(isCopilot);
}

async function requestWithRest(client: GithubClient, repo: RepoRef, n: number): Promise<boolean> {
  const path = `${repoPath(repo)}/pulls/${String(n)}/requested_reviewers`;
  try {
    await client.rest('POST', path, { reviewers: [COPILOT_BOT_LOGIN] });
  } catch (error) {
    if (client.statusOf(error) !== 422) throw error;
    client.ctx.logger.warn('GitHub refused the REST request of the bot review. Trying GraphQL.', { pullRequest: n });
    return false;
  }
  return hasBot(await client.rest<ApiRequestedReviewers>('GET', path));
}

/**
 * Requests the Copilot review (AC-1207.1, D-16). The REST call can answer 201 and drop the bot,
 * so the requested reviewers are read back, and the GraphQL mutation `requestReviewsByLogin` is the fallback.
 */
export async function requestBotReview(client: GithubClient, repo: RepoRef, n: number): Promise<'requested'> {
  if (await requestWithRest(client, repo, n)) return 'requested';
  const pull = await getPull(client, repo, n);
  if (pull.node_id === undefined) throw client.ctx.error('permanent', `Pull request ${String(n)} has no node ID.`);
  await client.graphql(REQUEST_BY_LOGIN, { id: pull.node_id, bots: [COPILOT_BOT_LOGIN] });
  return 'requested';
}

/** The newest submitted review of the Copilot bot after the given UTC time (AC-1207.2). */
export async function latestBotReview(client: GithubClient, repo: RepoRef, n: number, afterIso: string): Promise<Review | undefined> {
  const after = Date.parse(afterIso);
  // The type of the account is not part of a `Review`, so the filter reads the answer of GitHub.
  const bot = (await submittedReviews(client, repo, n))
    .filter((review) => isCopilot(review.user))
    .map(toReview)
    .filter((review) => Date.parse(review.submittedAt) > after);
  return bot.sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt)).at(-1);
}
