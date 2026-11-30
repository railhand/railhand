import type { RepoRef, Review, ReviewComment, ReviewInput } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import { getPull } from './pulls.ts';
import type { ApiReview } from './types.ts';

/** GitHub accepts at most 65536 characters in a review body. */
const MAX_BODY = 65_000;

interface ApiCreatedReview {
  html_url: string;
}

function bodyWithComments(body: string, comments: ReviewComment[]): string {
  const lines = comments.map((comment) => `- \`${comment.path}:${String(comment.line)}\`: ${comment.body}`);
  const text = `${body}\n\n${lines.join('\n')}`;
  return text.length <= MAX_BODY ? text : `${text.slice(0, MAX_BODY - 100)}\n\n(The text was cut at the GitHub limit.)`;
}

/**
 * Makes one review with the event `COMMENT` (AC-1208.1).
 * On a 422 (for example a line that is not in the diff) it tries once more with all
 * inline comments moved into the body, and logs the reason (AC-1208.2).
 */
export async function createReview(client: GithubClient, repo: RepoRef, n: number, review: ReviewInput): Promise<{ url: string }> {
  const commitId = review.commitSha ?? (await getPull(client, repo, n)).head.sha;
  const path = `${repoPath(repo)}/pulls/${String(n)}/reviews`;
  const send = (body: string, comments: object[]): Promise<ApiCreatedReview> =>
    client.rest<ApiCreatedReview>('POST', path, { commit_id: commitId, body, event: 'COMMENT', comments }, 0);
  const inline = review.comments.map((comment) => ({ path: comment.path, line: comment.line, side: 'RIGHT', body: comment.body }));
  try {
    return { url: (await send(review.body, inline)).html_url };
  } catch (error) {
    if (client.statusOf(error) !== 422 || review.comments.length === 0) throw error;
    client.ctx.logger.warn('GitHub answered 422 for the inline comments. Sending them in the review body.', {
      pullRequest: n,
      reason: (error as Error).message,
      comments: review.comments.length,
    });
    return { url: (await send(bodyWithComments(review.body, review.comments), [])).html_url };
  }
}

/** The login that GitHub shows for a user who was deleted. */
const DELETED_USER = 'ghost';

/** All submitted reviews of a pull request, oldest first. A pending review has no submit time and is left out. */
export async function listReviews(client: GithubClient, repo: RepoRef, n: number): Promise<Review[]> {
  const reviews = await client.paged<ApiReview>(`${repoPath(repo)}/pulls/${String(n)}/reviews?per_page=100`);
  return reviews.flatMap((review) =>
    review.submitted_at === undefined || review.submitted_at === null
      ? []
      : [
          {
            id: String(review.id),
            author: review.user?.login ?? DELETED_USER,
            submittedAt: review.submitted_at,
            state: review.state,
            body: review.body ?? '',
            ...(review.html_url === undefined ? {} : { url: review.html_url }),
          },
        ],
  );
}
