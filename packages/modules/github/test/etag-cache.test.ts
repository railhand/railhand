import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fixedClock } from '@railhand/core-testkit';
import type { FakeHttpReply, FakeHttpRoute, RecordedRequest } from '@railhand/core-testkit';
import { fixture, fixtureRoute, makeHost, nextLink, REPO, REPO_PATH } from './helpers.ts';

const PULLS = `${REPO_PATH}/pulls`;

/** The answers of a route with an ETag. A request with the same ETag in `if-none-match` gets 304 and no body. */
function etagRoute(path: string, answer: (request: RecordedRequest) => FakeHttpReply, version: () => string = () => 'v1'): FakeHttpRoute {
  return {
    method: 'GET',
    path,
    reply: (request) => {
      const etag = `"${version()}-${request.query.page ?? '1'}"`;
      if (request.headers['if-none-match'] === etag) return { status: 304, headers: { etag } };
      const reply = answer(request);
      return { ...reply, headers: { ...reply.headers, etag } };
    },
  };
}

function pullRoutes(version: () => string = () => 'v1'): FakeHttpRoute[] {
  return [
    etagRoute(`${PULLS}/7`, () => ({ fixture: fixture('pull-draft.json') }), version),
    etagRoute(
      `${PULLS}/7/files`,
      (r) => (r.query.page === '2' ? { fixture: fixture('pull-files-page2.json') } : { fixture: fixture('pull-files-page1.json'), headers: { link: nextLink(r, 2) } }),
      version,
    ),
    etagRoute(`${PULLS}/7/commits`, () => ({ fixture: fixture('pull-commits.json') }), version),
  ];
}

test('TC-1214 a read sends the ETag of the earlier answer, and a 304 answer gives the earlier body with its next page link', async (t) => {
  const { host, server } = await makeHost(t, pullRoutes());
  const first = await host.readPullRequest(REPO, 7);
  const second = await host.readPullRequest(REPO, 7);
  assert.deepEqual(second, first);
  assert.equal(second.files.length, 3);
  const gets = [`${PULLS}/7`, `${PULLS}/7/files`, `${PULLS}/7/commits`].flatMap((path) => server.requestsTo('GET', path));
  const withTag = gets.filter((request) => request.headers['if-none-match'] !== undefined);
  assert.equal(gets.length, 8, 'pull, two file pages and commits, twice');
  assert.equal(withTag.length, 4, 'every read of the second round has the ETag');
});

test('TC-1214 a changed resource gives a new ETag and the new body', async (t) => {
  let version = 'v1';
  const pull = JSON.parse(await readFile(fixture('pull-draft.json'), 'utf8')) as object;
  const changing = etagRoute(`${PULLS}/7`, () => ({ json: { ...pull, title: `Title ${version}` } }), () => version);
  const { host } = await makeHost(t, [changing, ...pullRoutes().slice(1)]);
  assert.equal((await host.readPullRequest(REPO, 7)).title, 'Title v1');
  version = 'v2';
  assert.equal((await host.readPullRequest(REPO, 7)).title, 'Title v2');
});

test('TC-1214 an answer over 500,000 characters is not kept, so the next read asks for the whole body again', async (t) => {
  const pull = JSON.parse(await readFile(fixture('pull-draft.json'), 'utf8')) as object;
  const big = etagRoute(`${PULLS}/7`, () => ({ json: { ...pull, body: 'x'.repeat(500_001) } }));
  const { host, server } = await makeHost(t, [big, ...pullRoutes().slice(1)]);
  await host.readPullRequest(REPO, 7);
  await host.readPullRequest(REPO, 7);
  assert.deepEqual(server.requestsTo('GET', `${PULLS}/7`).map((request) => request.headers['if-none-match']), [undefined, undefined]);
});

test('TC-1215 repoInfo is read once in 5 minutes, and again after that', async (t) => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const { host, server } = await makeHost(
    t,
    [
      fixtureRoute('GET', REPO_PATH, 'repo.json'),
      fixtureRoute('GET', `${REPO_PATH}/branches/main/protection`, 'branch-protection.json'),
      fixtureRoute('GET', `${REPO_PATH}/rules/branches/main`, 'rules-branches.json'),
    ],
    { clock },
  );
  const first = await host.repoInfo(REPO);
  clock.advance(299_000);
  assert.deepEqual(await host.repoInfo(REPO), first);
  assert.equal(server.requestsTo('GET', REPO_PATH).length, 1);
  assert.equal(server.requestsTo('GET', `${REPO_PATH}/branches/main/protection`).length, 1);
  clock.advance(2000);
  await host.repoInfo(REPO);
  assert.equal(server.requestsTo('GET', REPO_PATH).length, 2);
});

/** An answer with a body that cannot be read completely, as after a network failure. */
function brokenAnswer(): Response {
  return new Response(new ReadableStream({ start: (controller) => { controller.error(new TypeError('terminated')); } }));
}

test('TC-1218 a broken answer body is a transient OrchError', async (t) => {
  const { host, ctx } = await makeHost(t, []);
  ctx.http = { ...ctx.http, request: () => Promise.resolve(brokenAnswer()), text: () => brokenAnswer().text() };
  const transient = (error: Error & { kind?: string }): boolean => error.name === 'OrchError' && error.kind === 'transient' && !error.message.includes('per_page');
  await assert.rejects(host.listReviews(REPO, 7), transient);
  const check = { id: '4', name: 'build', status: 'completed' as const, url: 'https://github.com/o/r/actions/runs/9001/job/4', source: 'check-run' as const };
  await assert.rejects(host.readCheckLog(REPO, check, 10), transient);
});

test('TC-1218 a list is read for at most 100 pages', async (t) => {
  const endless: FakeHttpRoute = { method: 'GET', path: `${PULLS}/7/reviews`, reply: (request) => ({ json: [], headers: { link: nextLink(request, Number(request.query.page ?? '1') + 1) } }) };
  const { host, server } = await makeHost(t, [endless]);
  assert.deepEqual(await host.listReviews(REPO, 7), []);
  assert.equal(server.requests.length, 100);
});
