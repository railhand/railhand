import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixtureRoute, graphqlRoute, makeHost, REPO, REPO_PATH } from './helpers.ts';

const PULL = `${REPO_PATH}/pulls/7`;
const requestPost = { method: 'POST', path: `${PULL}/requested_reviewers`, status: 201, json: {} };
const mutationReply = { json: { data: { requestReviewsByLogin: { pullRequest: { id: 'PR_1' } } } } };

test('TC-1209 a dropped bot is requested again with GraphQL requestReviewsByLogin', async (t) => {
  const { host, server } = await makeHost(t, [
    requestPost,
    fixtureRoute('GET', `${PULL}/requested_reviewers`, 'requested-reviewers-empty.json'),
    fixtureRoute('GET', PULL, 'pull-draft.json'),
    graphqlRoute({ requestReviewsByLogin: () => mutationReply }),
  ]);
  assert.equal(await host.requestBotReview(REPO, 7), 'requested');
  assert.deepEqual(server.requestsTo('POST', requestPost.path)[0]?.json, { reviewers: ['copilot-pull-request-reviewer[bot]'] });
  const mutation = server.requestsTo('POST', '/api/graphql')[0]?.json as { query: string; variables: { id: string; bots: string[] } };
  assert.match(mutation.query, /requestReviewsByLogin/);
  assert.match(mutation.query, /botLogins/);
  assert.deepEqual(mutation.variables.bots, ['copilot-pull-request-reviewer[bot]']);
  assert.equal(mutation.variables.id, 'PR_kwDOAAAB7s5abcdef');
});

test('TC-1209 no GraphQL call when the read back shows the bot', async (t) => {
  const { host, server } = await makeHost(t, [requestPost, fixtureRoute('GET', `${PULL}/requested_reviewers`, 'requested-reviewers-copilot.json')]);
  assert.equal(await host.requestBotReview(REPO, 7), 'requested');
  assert.equal(server.requestsTo('POST', '/api/graphql').length, 0);
});

test('TC-1209 a 422 on the REST request also falls back to GraphQL', async (t) => {
  const { host, server } = await makeHost(t, [
    { ...requestPost, status: 422, json: { message: 'Validation Failed' } },
    fixtureRoute('GET', PULL, 'pull-draft.json'),
    graphqlRoute({ requestReviewsByLogin: () => mutationReply }),
  ]);
  assert.equal(await host.requestBotReview(REPO, 7), 'requested');
  assert.equal(server.requestsTo('POST', '/api/graphql').length, 1);
});

test('TC-1210 latestBotReview gives the newest submitted bot review after the time', async (t) => {
  const { host } = await makeHost(t, [fixtureRoute('GET', `${PULL}/reviews`, 'reviews.json')]);
  const review = await host.latestBotReview(REPO, 7, '2026-10-28T09:00:00Z');
  assert.equal(review?.id, '82');
  assert.equal(review.author, 'copilot-pull-request-reviewer[bot]');
  assert.equal(review.submittedAt, '2026-10-28T09:30:00Z');
  assert.equal(review.state, 'COMMENTED');
  assert.equal(await host.latestBotReview(REPO, 7, '2026-10-28T09:30:00Z'), undefined);
  assert.equal((await host.latestBotReview(REPO, 7, '2026-10-28T08:00:00Z'))?.id, '82');
});

test('TC-1210 botReviewer none returns disabled and sends no request', async (t) => {
  const { host, server } = await makeHost(t, [], { botReviewer: 'none' });
  assert.equal(await host.requestBotReview(REPO, 7), 'disabled');
  assert.equal(server.requests.length, 0);
});

test('TC-1227 a user or another bot with a login like Copilot does not count in the requested reviewers', async (t) => {
  const others = [
    { login: 'copilot-fan', type: 'User' },
    { login: 'Copilot', type: 'User' },
    { login: 'copilot-helper[bot]', type: 'Bot' },
  ];
  const { host, server } = await makeHost(t, [
    requestPost,
    { method: 'GET', path: `${PULL}/requested_reviewers`, json: { users: others, teams: [] } },
    fixtureRoute('GET', PULL, 'pull-draft.json'),
    graphqlRoute({ requestReviewsByLogin: () => mutationReply }),
  ]);
  assert.equal(await host.requestBotReview(REPO, 7), 'requested');
  assert.equal(server.requestsTo('POST', '/api/graphql').length, 1);
});

test('TC-1227 latestBotReview takes only a review of a known Copilot login of the type Bot', async (t) => {
  const review = (id: number, login: string, type: string) => ({ id, user: { login, type }, state: 'COMMENTED', body: 'x', submitted_at: `2026-10-28T09:0${String(id)}:00Z` });
  const reviews = [
    review(1, 'copilot-pull-request-reviewer[bot]', 'Bot'),
    review(2, 'copilot-pull-request-reviewer-fan', 'User'),
    review(3, 'copilot-pull-request-reviewer[bot]', 'User'),
    review(4, 'copilot-pull-request-reviewer-copy[bot]', 'Bot'),
  ];
  const { host } = await makeHost(t, [{ method: 'GET', path: `${PULL}/reviews`, json: reviews }]);
  assert.equal((await host.latestBotReview(REPO, 7, '2026-10-28T08:00:00Z'))?.id, '1');
});
