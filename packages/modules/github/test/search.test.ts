import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '@railhand/core-testkit';
import { API, fixtureRoute, makeHost } from './helpers.ts';

const SEARCH = `${API}/search/code`;

test('TC-1212 searchCode limits the query to each configured org and maps hits', async (t) => {
  const { host, server } = await makeHost(
    t,
    [fixtureRoute('GET', SEARCH, 'search-code.json')],
    { orgs: ['yourcompany-oss', 'yourcompany-labs'] },
  );
  const hits = await host.searchCode('greeting language:ts');
  assert.deepEqual(hits, [
    { repo: { hostId: 'public', owner: 'yourcompany-oss', name: 'demo-service' }, path: 'src/greeting.ts' },
    { repo: { hostId: 'public', owner: 'yourcompany-oss', name: 'demo-client' }, path: 'src/client.ts' },
  ]);
  const queries = server.requestsTo('GET', SEARCH).map((request) => request.query.q);
  assert.deepEqual(queries, ['greeting language:ts org:yourcompany-oss', 'greeting language:ts org:yourcompany-labs']);
});

test('TC-1212 a rate limited search is transient with the wait time', async (t) => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const reset = String(Date.parse('2026-10-28T10:00:30Z') / 1000);
  const { host } = await makeHost(
    t,
    [{ method: 'GET', path: SEARCH, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }, json: { message: 'API rate limit exceeded' } }],
    { clock },
  );
  await assert.rejects(host.searchCode('x'), (error: Error & { kind?: string; retryAfterMs?: number }) => error.kind === 'transient' && error.retryAfterMs === 30_000);
});

test('TC-1212 without orgs no search runs, because it would search all of the host', async (t) => {
  const { host, server, ctx } = await makeHost(t, [], { orgs: [] });
  assert.deepEqual(await host.searchCode('x'), []);
  assert.equal(server.requests.length, 0);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn'));
});
