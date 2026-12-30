import type { AuthorType, RepoRef, ReviewThread, ThreadComment } from '@railhand/core-api';
import { repoPath, type GithubClient } from './client.ts';

const MAX_PAGES = 100;

const COMMENT_FIELDS = 'nodes { id databaseId body createdAt state author { __typename login } }';
const THREAD_FIELDS = `id isResolved isOutdated path line originalLine comments(first: 100) { ${COMMENT_FIELDS} }`;
const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { ${THREAD_FIELDS} }
      }
    }
  }
}`;

const FIRST_COMMENT_QUERY = `query($id: ID!) {
  node(id: $id) { ... on PullRequestReviewThread { comments(first: 1) { nodes { databaseId } } } }
}`;

const RESOLVE = `mutation($id: ID!) {
  resolveReviewThread(input: { threadId: $id }) { thread { id isResolved } }
}`;

interface GqlComment {
  id: string;
  body: string;
  createdAt: string;
  /** `PENDING` for a comment of a review that is not submitted yet. */
  state?: string;
  author: { __typename: string; login: string } | null;
}

interface GqlThread {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path?: string | null;
  line?: number | null;
  originalLine?: number | null;
  comments: { nodes: GqlComment[] };
}

interface ThreadsAnswer {
  repository: {
    pullRequest: {
      reviewThreads: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: GqlThread[] };
    } | null;
  } | null;
}

const authorType = (comment: GqlComment | undefined): AuthorType => (comment?.author?.__typename === 'Bot' ? 'Bot' : 'User');

function toComment(comment: GqlComment): ThreadComment {
  return {
    id: comment.id,
    author: comment.author?.login ?? 'ghost',
    authorType: authorType(comment),
    body: comment.body,
    createdAt: comment.createdAt,
  };
}

/**
 * A thread without its pending comments, or `undefined` when no comment is left.
 * GitHub shows the user of the token the comments of a review that this user did not submit. They are private drafts.
 */
function submittedPart(thread: GqlThread): GqlThread | undefined {
  const nodes = thread.comments.nodes.filter((comment) => comment.state !== 'PENDING');
  return nodes.length === 0 ? undefined : { ...thread, comments: { nodes } };
}

function toThread(thread: GqlThread): ReviewThread {
  const line = thread.line ?? thread.originalLine ?? undefined;
  return {
    id: thread.id,
    isResolved: thread.isResolved,
    isOutdated: thread.isOutdated,
    ...(thread.path === null || thread.path === undefined ? {} : { path: thread.path }),
    ...(line === undefined ? {} : { line }),
    authorType: authorType(thread.comments.nodes[0]),
    comments: thread.comments.nodes.map(toComment),
  };
}

/** All review threads of a pull request, all pages (AC-1206.1). Up to 100 comments of each thread are read. A pending comment is not listed. */
export async function listReviewThreads(client: GithubClient, repo: RepoRef, n: number): Promise<ReviewThread[]> {
  const threads: ReviewThread[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data: ThreadsAnswer = await client.graphql<ThreadsAnswer>(THREADS_QUERY, { owner: repo.owner, name: repo.name, number: n, cursor });
    const connection = data.repository?.pullRequest?.reviewThreads;
    if (connection === undefined) throw client.ctx.error('permanent', `Pull request ${String(n)} was not found.`);
    threads.push(...connection.nodes.flatMap((thread) => submittedPart(thread) ?? []).map(toThread));
    if (!connection.pageInfo.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }
  return threads;
}

/** Replies to the first comment of a thread (AC-1206.2). */
export async function replyToThread(client: GithubClient, repo: RepoRef, n: number, threadId: string, body: string): Promise<void> {
  const data = await client.graphql<{ node: { comments: { nodes: { databaseId: number }[] } } | null }>(FIRST_COMMENT_QUERY, { id: threadId });
  const first = data.node?.comments.nodes[0];
  if (first === undefined) throw client.ctx.error('permanent', `Review thread ${threadId} was not found or has no comment.`);
  await client.rest('POST', `${repoPath(repo)}/pulls/${String(n)}/comments/${String(first.databaseId)}/replies`, { body }, 0);
}

/** Resolves a thread with the GraphQL mutation (AC-1206.2). */
export async function resolveThread(client: GithubClient, threadId: string): Promise<void> {
  await client.graphql(RESOLVE, { id: threadId });
}
