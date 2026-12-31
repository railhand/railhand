import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { FakeHttpRoute } from '@railhand/core-testkit';
import { fixture, fixtureRoute, graphqlRoute, makeHost, nextLink, REPO, REPO_PATH } from './helpers.ts';

const PULLS = `${REPO_PATH}/pulls`;
const markReadyReply = { json: { data: { markPullRequestReadyForReview: { pullRequest: { id: 'PR_kwDOAAAB7s5abcdef' } } } } };

const writeRoutes = (): FakeHttpRoute[] => [
  fixtureRoute('GET', PULLS, 'pulls-list.json', { query: { head: 'yourcompany-oss:proj-12-part-1', state: 'open' } }),
  { method: 'POST', path: PULLS, status: 201, fixture: fixture('pull-draft.json') },
  fixtureRoute('GET', `${PULLS}/7`, 'pull-draft.json'),
  { method: 'PATCH', path: `${PULLS}/7`, json: {} },
  graphqlRoute({ markPullRequestReadyForReview: () => markReadyReply }),
  {
    method: 'GET',
    path: `${PULLS}/7/files`,
    reply: (r) =>
      r.query.page === '2'
        ? { fixture: fixture('pull-files-page2.json') }
        : { fixture: fixture('pull-files-page1.json'), headers: { link: nextLink(r, 2) } },
  },
  fixtureRoute('GET', `${PULLS}/7/commits`, 'pull-commits.json'),
  { method: 'POST', path: `${PULLS}/7/requested_reviewers`, status: 201, json: {} },
  { method: 'POST', path: `${REPO_PATH}/issues/7/labels`, json: [] },
];

test('TC-1206 find, open, update, ready, reviewers and labels use the matching endpoints', async (t) => {
  const { host, server } = await makeHost(t, writeRoutes(), { reviewers: ['jdoe'] });
  const found = await host.findPullRequest(REPO, 'proj-12-part-1');
  assert.equal(found?.number, 7);
  assert.equal(found.draft, true);
  assert.equal(found.headBranch, 'proj-12-part-1');
  assert.equal(found.url, 'https://github.com/yourcompany-oss/demo-service/pull/7');

  const opened = await host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'proj-12-part-1', base: 'main' });
  assert.equal(opened.number, 7);
  assert.deepEqual(server.requestsTo('POST', PULLS)[0]?.json, { title: 'T', body: 'B', head: 'proj-12-part-1', base: 'main', draft: true });

  await host.updatePullRequest(REPO, 7, { title: 'New', body: 'Body' });
  assert.deepEqual(server.requestsTo('PATCH', `${PULLS}/7`)[0]?.json, { title: 'New', body: 'Body' });

  await host.markReady(REPO, 7);
  const mutation = server.requestsTo('POST', '/api/graphql')[0]?.json as { query: string; variables: { id: string } };
  assert.match(mutation.query, /markPullRequestReadyForReview/);
  assert.equal(mutation.variables.id, 'PR_kwDOAAAB7s5abcdef');

  await host.requestReviewers(REPO, 7, ['jdoe'], []);
  assert.deepEqual(server.requestsTo('POST', `${PULLS}/7/requested_reviewers`)[0]?.json, { reviewers: ['jdoe'] });

  await host.addLabels(REPO, 7, ['railhand']);
  assert.deepEqual(server.requestsTo('POST', `${REPO_PATH}/issues/7/labels`)[0]?.json, { labels: ['railhand'] });
});

test('TC-1206 readPullRequest returns all files of all pages with commits and merge state', async (t) => {
  const { host } = await makeHost(t, writeRoutes());
  const details = await host.readPullRequest(REPO, 7);
  assert.equal(details.files.length, 3);
  assert.equal(details.files[0]?.patch?.startsWith('@@'), true);
  assert.equal(details.files[2]?.status, 'renamed');
  assert.equal(details.files[2].previousPath, 'docs/old-name.md');
  assert.equal(details.files[2].patch, undefined);
  assert.equal(details.commits.length, 2);
  assert.equal(details.commits[0]?.author, 'octocat');
  assert.equal(details.commits[1]?.author, 'Mona Lisa');
  assert.deepEqual(details.labels, ['railhand']);
  assert.equal(details.mergeable, true);
  assert.equal(details.behind, false);
  assert.equal(details.merged, false);
  assert.equal(details.headSha, '6dcb09b5b57875f334f61aebed695e2e4193db5e');
});

test('TC-1206 readPullRequest gives the repository of the head branch, and an empty text when that repository is gone', async (t) => {
  const pull = JSON.parse(await readFile(fixture('pull-draft.json'), 'utf8')) as { head: Record<string, unknown> };
  const others = writeRoutes().filter((route) => route.path !== `${PULLS}/7` || route.method !== 'GET');
  for (const [repo, expected] of [[{ full_name: 'yourcompany-oss/demo-service' }, 'yourcompany-oss/demo-service'], [{ full_name: 'someone/demo-service' }, 'someone/demo-service'], [null, '']] as const) {
    const { host } = await makeHost(t, [...others, { method: 'GET', path: `${PULLS}/7`, json: { ...pull, head: { ...pull.head, repo } } }]);
    assert.equal((await host.readPullRequest(REPO, 7)).headRepo, expected);
  }
});

test('TC-1206 markReady does nothing for a pull request that is not a draft', async (t) => {
  const { host, server } = await makeHost(t, [{ method: 'GET', path: `${PULLS}/7`, json: { number: 7, draft: false, node_id: 'PR_1' } }]);
  await host.markReady(REPO, 7);
  assert.equal(server.requestsTo('POST', '/api/graphql').length, 0);
});

test('TC-1206 mergeable_state dirty is a conflict and behind is behind', async (t) => {
  const pull = (state: string): object => ({
    number: 7,
    state: 'closed',
    merged: true,
    mergeable_state: state,
    head: { ref: 'b', sha: 's' },
    base: { ref: 'main' },
    labels: [],
    body: null,
    title: 'x',
    html_url: 'u',
    draft: false,
  });
  const { host } = await makeHost(t, [
    { method: 'GET', path: `${PULLS}/1`, json: pull('dirty') },
    { method: 'GET', path: `${PULLS}/2`, json: pull('behind') },
    { method: 'GET', path: `${PULLS}/1/files`, json: [] },
    { method: 'GET', path: `${PULLS}/1/commits`, json: [] },
    { method: 'GET', path: `${PULLS}/2/files`, json: [] },
    { method: 'GET', path: `${PULLS}/2/commits`, json: [] },
  ]);
  const dirty = await host.readPullRequest(REPO, 1);
  assert.equal(dirty.mergeable, false);
  assert.equal(dirty.behind, false);
  assert.equal(dirty.merged, true);
  assert.equal(dirty.state, 'closed');
  assert.equal(dirty.body, '');
  const behind = await host.readPullRequest(REPO, 2);
  assert.equal(behind.mergeable, true);
  assert.equal(behind.behind, true);
});

test('TC-1206 requestReviewers uses the configured lists when none are given and drops the pull request author', async (t) => {
  const { host, server } = await makeHost(
    t,
    [
      fixtureRoute('GET', `${PULLS}/7`, 'pull-draft.json'),
      { method: 'POST', path: `${PULLS}/7/requested_reviewers`, status: 201, json: {} },
    ],
    { reviewers: ['jdoe', 'octocat'], reviewerTeams: ['yourcompany/core-team'] },
  );
  await host.requestReviewers(REPO, 7, [], []);
  // octocat opened the pull request, so GitHub would refuse the whole request. The module drops that login.
  assert.deepEqual(server.requestsTo('POST', `${PULLS}/7/requested_reviewers`)[0]?.json, { reviewers: ['jdoe'], team_reviewers: ['core-team'] });
});

test('TC-1206 a request with only the author as reviewer makes no call', async (t) => {
  const { host, server } = await makeHost(t, [fixtureRoute('GET', `${PULLS}/7`, 'pull-draft.json')]);
  await host.requestReviewers(REPO, 7, ['octocat'], []);
  assert.equal(server.requestsTo('POST').length, 0);
});

test('TC-1206 no reviewers anywhere means no API call, so GitHub uses CODEOWNERS', async (t) => {
  const { host, server } = await makeHost(t, []);
  await host.requestReviewers(REPO, 7, [], []);
  await host.addLabels(REPO, 7, []);
  await host.updatePullRequest(REPO, 7, {});
  assert.equal(server.requests.length, 0);
});

test('TC-1206 a merge state that GitHub still computes counts as mergeable and not behind', async (t) => {
  const pull = { number: 3, state: 'open', mergeable_state: 'unknown', head: { ref: 'b', sha: 's' }, base: { ref: 'main' }, title: 'x', html_url: 'u' };
  const { host } = await makeHost(t, [
    { method: 'GET', path: `${PULLS}/3`, json: pull },
    { method: 'GET', path: `${PULLS}/3/files`, json: [] },
    { method: 'GET', path: `${PULLS}/3/commits`, json: [] },
  ]);
  const read = await host.readPullRequest(REPO, 3);
  assert.equal(read.mergeable, true);
  assert.equal(read.behind, false);
});

test('TC-1206 findPullRequest gives undefined when no open pull request has the branch', async (t) => {
  const { host } = await makeHost(t, [{ method: 'GET', path: PULLS, json: [] }]);
  assert.equal(await host.findPullRequest(REPO, 'none'), undefined);
});

test('TC-1206 a link to another origin is not followed, so the token stays safe', async (t) => {
  const { host } = await makeHost(t, [
    fixtureRoute('GET', `${PULLS}/7`, 'pull-draft.json'),
    { method: 'GET', path: `${PULLS}/7/files`, json: [], headers: { link: '<https://evil.example/files?page=2>; rel="next"' } },
    { method: 'GET', path: `${PULLS}/7/commits`, json: [] },
  ]);
  await assert.rejects(host.readPullRequest(REPO, 7), (error: Error & { kind?: string }) => error.kind === 'permanent');
});
