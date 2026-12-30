import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FakeHttpReply } from '@railhand/core-testkit';
import { fixture, graphqlRoute, makeHost, REPO, REPO_PATH } from './helpers.ts';

const threadRoute = graphqlRoute({
  reviewThreads: (variables) => ({ fixture: fixture(variables.cursor === undefined || variables.cursor === null ? 'graphql-threads-page1.json' : 'graphql-threads-page2.json') }),
  'node(id:': () => ({ json: { data: { node: { comments: { nodes: [{ databaseId: 501 }] } } } } }),
  resolveReviewThread: () => ({ json: { data: { resolveReviewThread: { thread: { id: 'PRRT_kwDOAAAB7s5aaa', isResolved: true } } } } }),
});
const replyRoute: { method: string; path: string; status: number; json: object } = {
  method: 'POST',
  path: `${REPO_PATH}/pulls/7/comments/501/replies`,
  status: 201,
  json: { id: 900 },
};

test('TC-1208 listReviewThreads reads all pages with author types', async (t) => {
  const { host, server } = await makeHost(t, [threadRoute]);
  const threads = await host.listReviewThreads(REPO, 7);
  assert.equal(threads.length, 2);
  assert.equal(threads[0]?.id, 'PRRT_kwDOAAAB7s5aaa');
  assert.equal(threads[0].authorType, 'Bot');
  assert.equal(threads[0].isResolved, false);
  assert.equal(threads[0].path, 'src/greeting.ts');
  assert.equal(threads[0].line, 2);
  assert.equal(threads[1]?.authorType, 'User');
  assert.equal(threads[1].isResolved, true);
  assert.equal(threads[1].isOutdated, true);
  assert.equal(threads[1].line, 4);
  assert.equal(threads[1].comments.length, 2);
  assert.equal(threads[1].comments[1]?.author, 'ghost');
  assert.equal(threads[1].comments[0]?.createdAt, '2026-10-28T09:40:00Z');
  assert.equal(server.requestsTo('POST', '/api/graphql').length, 2);
});

test('TC-1208 replyToThread replies to the first comment and resolveThread sends the mutation', async (t) => {
  const { host, server } = await makeHost(t, [threadRoute, replyRoute]);
  await host.replyToThread(REPO, 7, 'PRRT_kwDOAAAB7s5aaa', 'Fixed in the next commit.');
  assert.deepEqual(server.requestsTo('POST', replyRoute.path)[0]?.json, { body: 'Fixed in the next commit.' });
  await host.resolveThread(REPO, 'PRRT_kwDOAAAB7s5aaa');
  const sent = server.requestsTo('POST', '/api/graphql').map((request) => (request.json as { query: string }).query);
  assert.ok(sent.some((query) => query.includes('resolveReviewThread')));
});

test('TC-1208 a thread without comments or an unknown thread is a permanent error', async (t) => {
  const empty: FakeHttpReply = { json: { data: { node: null } } };
  const { host } = await makeHost(t, [graphqlRoute({ 'node(id:': () => empty })]);
  await assert.rejects(host.replyToThread(REPO, 7, 'nope', 'x'), (error: Error & { kind?: string }) => error.kind === 'permanent');
});

test('TC-1208 GraphQL errors in a 200 answer become an OrchError', async (t) => {
  const { host } = await makeHost(t, [
    graphqlRoute({ resolveReviewThread: () => ({ json: { data: null, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a node' }] } }) }),
  ]);
  await assert.rejects(host.resolveThread(REPO, 'x'), (error: Error & { kind?: string }) => error.name === 'OrchError' && error.kind === 'permanent');
});

test('TC-1208 a GraphQL rate limit error is transient', async (t) => {
  const { host } = await makeHost(t, [
    graphqlRoute({ resolveReviewThread: () => ({ json: { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] } }) }),
  ]);
  await assert.rejects(host.resolveThread(REPO, 'x'), (error: Error & { kind?: string }) => error.kind === 'transient');
});

test('a pending review comment is not listed', async (t) => {
  const comment = (id: string, state: string, type = 'User'): object => ({ id, body: `text ${id}`, createdAt: '2026-10-28T10:00:00Z', state, author: { __typename: type, login: 'jdoe' } });
  const thread = (id: string, comments: object[]): object => ({ id, isResolved: false, isOutdated: false, path: 'a.ts', line: 1, comments: { nodes: comments } });
  const nodes = [thread('only-draft', [comment('1', 'PENDING')]), thread('with-draft-reply', [comment('2', 'SUBMITTED', 'Bot'), comment('3', 'PENDING')])];
  const reviewThreads = { pageInfo: { hasNextPage: false, endCursor: null }, nodes };
  const { host, server } = await makeHost(t, [graphqlRoute({ reviewThreads: () => ({ json: { data: { repository: { pullRequest: { reviewThreads } } } } }) })]);
  const threads = await host.listReviewThreads(REPO, 7);
  assert.deepEqual(threads.map((entry) => [entry.id, entry.authorType, entry.comments.map((item) => item.id)]), [['with-draft-reply', 'Bot', ['2']]]);
  const { query } = server.requestsTo('POST', '/api/graphql')[0]?.json as { query: string };
  assert.match(query, /comments\(first: 100\) \{ nodes \{[^}]*\bstate\b/);
});
