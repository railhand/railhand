import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, fixtureRoute, graphqlRoute, makeHost, REPO, REPO_PATH, watchRetries } from './helpers.ts';

const PULLS = `${REPO_PATH}/pulls`;
const REVIEWS = `${PULLS}/7/reviews`;
const REPLIES = `${PULLS}/7/comments/501/replies`;
const threadRoute = graphqlRoute({ 'node(id:': () => ({ json: { data: { node: { comments: { nodes: [{ databaseId: 501 }] } } } } }) });
const transient = (error: Error & { kind?: string }): boolean => error.kind === 'transient';

test('TC-1217 a review that gets a 502 is sent once and the error is transient', async (t) => {
  const { host, server, ctx } = await makeHost(t, [{ method: 'POST', path: REVIEWS, status: 502, json: {} }]);
  const seen = watchRetries(ctx);
  await assert.rejects(host.createReview(REPO, 7, { body: 'x', comments: [], commitSha: 's' }), transient);
  assert.equal(server.requestsTo('POST', REVIEWS).length, 1);
  assert.equal(seen.get(`POST ${REVIEWS}`), 0);
});

test('TC-1217 a reply to a thread is sent once and the error is transient', async (t) => {
  const { host, server, ctx } = await makeHost(t, [threadRoute, { method: 'POST', path: REPLIES, status: 502, json: {} }]);
  const seen = watchRetries(ctx);
  await assert.rejects(host.replyToThread(REPO, 7, 'PRRT_1', 'Done.'), transient);
  assert.equal(server.requestsTo('POST', REPLIES).length, 1);
  assert.equal(seen.get(`POST ${REPLIES}`), 0);
});

test('TC-1217 a pull request that gets a 502 is created once and the error is transient', async (t) => {
  const { host, server, ctx } = await makeHost(t, [{ method: 'POST', path: PULLS, status: 502, json: {} }]);
  const seen = watchRetries(ctx);
  await assert.rejects(host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'proj-12-part-1', base: 'main' }), transient);
  assert.equal(server.requestsTo('POST', PULLS).length, 1);
  assert.equal(seen.get(`POST ${PULLS}`), 0);
});

test('TC-1217 a 422 answer for a pull request that already exists gives the open pull request', async (t) => {
  const { host } = await makeHost(t, [
    { method: 'POST', path: PULLS, status: 422, json: { message: 'Validation Failed' } },
    fixtureRoute('GET', PULLS, 'pulls-list.json', { query: { head: 'yourcompany-oss:proj-12-part-1', state: 'open' } }),
  ]);
  const pull = await host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'proj-12-part-1', base: 'main' });
  assert.equal(pull.headBranch, 'proj-12-part-1');
});

test('TC-1217 a 422 answer without an open pull request for the branch stays an error', async (t) => {
  const { host } = await makeHost(t, [
    { method: 'POST', path: PULLS, status: 422, fixture: fixture('review-422.json') },
    { method: 'GET', path: PULLS, json: [] },
  ]);
  await assert.rejects(host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'other', base: 'main' }), (error: Error & { kind?: string }) => error.kind === 'permanent');
});
