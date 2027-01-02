import type { RepoRef, Review, ReviewComment, ReviewInput } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';
import { getPull } from './pulls.ts';
import type { ApiReview } from './types.ts';

/** GitHub accepts at most 65536 characters in a review body. */
const MAX_BODY = 65_000;
const CUT_NOTE = '(The text was cut at the GitHub limit.)';

interface ApiCreatedReview {
  html_url: string;
}

/** Joins the parts of a body with an empty line between them. An empty part is skipped. */
function joinParts(...parts: string[]): string {
  return parts.filter((part) => part !== '').join('\n\n');
}

/** Splits the hidden comment at the end of a body from the text. The engine finds a posted review by this comment. */
function splitMarker(body: string): { text: string; marker: string } {
  const text = body.trimEnd();
  const start = text.lastIndexOf('<!--');
  if (start < 0 || !text.endsWith('-->')) return { text, marker: '' };
  return { text: text.slice(0, start).trimEnd(), marker: text.slice(start) };
}

/** A body that fits the GitHub limit. A longer body loses the end of its text, and the hidden comment stays at the end. */
function fitBody(body: string): string {
  if (body.length <= MAX_BODY) return body;
  const { text, marker } = splitMarker(body);
  let head = text.slice(0, MAX_BODY - joinParts(CUT_NOTE, marker).length - 2);
  // A hidden comment that the cut left open would also hide the note after it.
  const open = head.lastIndexOf('<!--');
  if (open > head.lastIndexOf('-->')) head = head.slice(0, open);
  return joinParts(head, CUT_NOTE, marker);
}

/** The body of the second call: the text of the review and the inline comments as a list. */
function bodyWithComments(body: string, comments: ReviewComment[]): string {
  const list = comments.map((comment) => `- \`${comment.path}:${String(comment.line)}\`: ${comment.body}`).join('\n');
  const { text, marker } = splitMarker(body);
  const whole = joinParts(text, list, marker);
  // In a body that is too long the list comes first, so the cut removes the text and not the inline comments.
  return fitBody(whole.length <= MAX_BODY ? whole : joinParts(list, text, marker));
}

/**
 * Makes one review with the event `COMMENT` (AC-1208.1). A body over the GitHub limit is cut, because GitHub refuses it.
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
    return { url: (await send(fitBody(review.body), inline)).html_url };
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

/** A review that was submitted. A pending review has no submit time. */
export type SubmittedReview = ApiReview & { submitted_at: string };

function isSubmitted(review: ApiReview): review is SubmittedReview {
  return review.submitted_at !== undefined && review.submitted_at !== null;
}

/** All submitted reviews of a pull request as GitHub gives them, oldest first. A pending review is left out. */
export async function submittedReviews(client: GithubClient, repo: RepoRef, n: number): Promise<SubmittedReview[]> {
  const reviews = await client.paged<ApiReview>(`${repoPath(repo)}/pulls/${String(n)}/reviews?per_page=100`);
  return reviews.filter(isSubmitted);
}

export function toReview(review: SubmittedReview): Review {
  return {
    id: String(review.id),
    author: review.user?.login ?? DELETED_USER,
    submittedAt: review.submitted_at,
    state: review.state,
    body: review.body ?? '',
    ...(review.html_url === undefined ? {} : { url: review.html_url }),
  };
}

/** The submitted reviews of a pull request (AC-1208.3). */
export async function listReviews(client: GithubClient, repo: RepoRef, n: number): Promise<Review[]> {
  return (await submittedReviews(client, repo, n)).map(toReview);
}
