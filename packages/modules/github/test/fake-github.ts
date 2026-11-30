import type { FakeHttpReply, FakeHttpRoute, RecordedRequest } from '@railhand/core-testkit';
import { API, REPO_PATH } from './helpers.ts';

interface StoredPull {
  number: number;
  title: string;
  body: string;
  draft: boolean;
  head: string;
  base: string;
  labels: string[];
  reviews: { id: number; body: string; submittedAt: string }[];
}

const SHA = '6dcb09b5b57875f334f61aebed695e2e4193db5e';
const ok = (json: unknown, status = 200): FakeHttpReply => ({ status, json });
const originOf = (request: RecordedRequest): string => `http://${request.headers.host ?? ''}`;
const notFound = (): FakeHttpReply => ok({ message: 'Not Found' }, 404);

function pullJson(origin: string, pull: StoredPull): object {
  return {
    number: pull.number,
    node_id: `PR_${String(pull.number)}`,
    html_url: `${origin}/yourcompany-oss/demo-service/pull/${String(pull.number)}`,
    state: 'open',
    draft: pull.draft,
    title: pull.title,
    body: pull.body,
    user: { login: 'octocat', type: 'User' },
    labels: pull.labels.map((name) => ({ name })),
    head: { ref: pull.head, sha: SHA },
    base: { ref: pull.base, sha: 'b'.repeat(40) },
    merged: false,
    mergeable_state: 'clean',
  };
}

function reviewJson(review: StoredPull['reviews'][number]): object {
  return { id: review.id, user: { login: 'octocat', type: 'User' }, body: review.body, state: 'COMMENTED', submitted_at: review.submittedAt };
}

/**
 * A small stateful fake of the GitHub REST and GraphQL calls that the `CodeHost` contract needs.
 * It is written by hand from the public API docs. It keeps the pull requests in memory.
 */
export function fakeGithubRoutes(): FakeHttpRoute[] {
  const pulls = new Map<number, StoredPull>();
  const find = (request: RecordedRequest): StoredPull | undefined => pulls.get(Number(request.params.n));
  const withPull = (build: (pull: StoredPull, request: RecordedRequest) => FakeHttpReply): ((request: RecordedRequest) => FakeHttpReply) => {
    return (request) => {
      const pull = find(request);
      return pull === undefined ? notFound() : build(pull, request);
    };
  };
  const body = (request: RecordedRequest): Record<string, unknown> => (request.json ?? {}) as Record<string, unknown>;
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  return [
    { method: 'GET', path: REPO_PATH, json: { default_branch: 'main', clone_url: 'https://github.com/yourcompany-oss/demo-service.git' } },
    { method: 'GET', path: `${REPO_PATH}/branches/main/protection`, status: 404, json: { message: 'Branch not protected' } },
    { method: 'GET', path: `${REPO_PATH}/rules/branches/main`, json: [] },
    {
      method: 'GET',
      path: `${REPO_PATH}/pulls`,
      reply: (request) => ok([...pulls.values()].filter((pull) => `yourcompany-oss:${pull.head}` === request.query.head).map((pull) => pullJson(originOf(request), pull))),
    },
    {
      method: 'POST',
      path: `${REPO_PATH}/pulls`,
      reply: (request) => {
        const input = body(request);
        const pull: StoredPull = {
          number: pulls.size + 1,
          title: text(input.title),
          body: text(input.body),
          draft: input.draft === true,
          head: text(input.head),
          base: text(input.base),
          labels: [],
          reviews: [],
        };
        pulls.set(pull.number, pull);
        return ok(pullJson(originOf(request), pull), 201);
      },
    },
    { method: 'GET', path: `${REPO_PATH}/pulls/:n`, reply: withPull((pull, request) => ok(pullJson(originOf(request), pull))) },
    {
      method: 'PATCH',
      path: `${REPO_PATH}/pulls/:n`,
      reply: withPull((pull, request) => {
        const input = body(request);
        if (typeof input.title === 'string') pull.title = input.title;
        if (typeof input.body === 'string') pull.body = input.body;
        return ok(pullJson(originOf(request), pull));
      }),
    },
    { method: 'GET', path: `${REPO_PATH}/pulls/:n/files`, reply: withPull(() => ok([])) },
    { method: 'GET', path: `${REPO_PATH}/pulls/:n/commits`, reply: withPull(() => ok([])) },
    { method: 'POST', path: `${REPO_PATH}/pulls/:n/requested_reviewers`, reply: withPull(() => ok({}, 201)) },
    { method: 'GET', path: `${REPO_PATH}/pulls/:n/requested_reviewers`, reply: withPull(() => ok({ users: [{ login: 'Copilot', type: 'Bot' }], teams: [] })) },
    {
      method: 'GET',
      path: `${REPO_PATH}/pulls/:n/reviews`,
      reply: withPull((pull) => ok(pull.reviews.map(reviewJson))),
    },
    {
      method: 'POST',
      path: `${REPO_PATH}/pulls/:n/reviews`,
      reply: withPull((pull, request) => {
        const id = pull.reviews.length + 1;
        pull.reviews.push({ id, body: text(body(request).body), submittedAt: '2026-10-28T10:00:00Z' });
        return ok({ id, html_url: `${originOf(request)}/yourcompany-oss/demo-service/pull/${String(pull.number)}#pullrequestreview-${String(id)}` });
      }),
    },
    {
      method: 'POST',
      path: `${REPO_PATH}/issues/:n/labels`,
      reply: withPull((pull, request) => {
        for (const label of (body(request).labels ?? []) as string[]) if (!pull.labels.includes(label)) pull.labels.push(label);
        return ok(pull.labels.map((name) => ({ name })));
      }),
    },
    ...otherRoutes(pulls),
  ];
}

function otherRoutes(pulls: Map<number, StoredPull>): FakeHttpRoute[] {
  return [
    { method: 'GET', path: `${REPO_PATH}/commits/:sha/check-runs`, json: { total_count: 0, check_runs: [] } },
    { method: 'GET', path: `${REPO_PATH}/commits/:sha/status`, json: { state: 'success', statuses: [] } },
    { method: 'GET', path: `${API}/search/code`, json: { total_count: 0, items: [] } },
    {
      method: 'POST',
      path: '/api/graphql',
      reply: (request) => {
        const { query = '', variables = {} } = (request.json ?? {}) as { query?: string; variables?: Record<string, unknown> };
        if (query.includes('markPullRequestReadyForReview')) {
          const pull = [...pulls.values()].find((entry) => `PR_${String(entry.number)}` === variables.id);
          if (pull !== undefined) pull.draft = false;
          return ok({ data: { markPullRequestReadyForReview: { pullRequest: { id: variables.id } } } });
        }
        if (query.includes('reviewThreads')) {
          return ok({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } });
        }
        return ok({ data: null, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a node with the global id' }] });
      },
    },
  ];
}
