import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startFakeHttp, tempDir } from '../src/index.ts';

test('TC-906 a route with 429 then 200 answers in order and an unknown call fails the test', async () => {
  const server = await startFakeHttp([
    {
      method: 'GET',
      path: '/limited',
      sequence: [
        { status: 429, headers: { 'Retry-After': '1' }, json: { message: 'slow down' } },
        { status: 200, json: { ok: true } },
      ],
    },
  ]);
  const first = await fetch(`${server.url}/limited`);
  assert.equal(first.status, 429);
  assert.equal(first.headers.get('retry-after'), '1');
  const second = await fetch(`${server.url}/limited`);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true });
  const unknown = await fetch(`${server.url}/unknown`);
  assert.equal(unknown.status, 404);
  assert.equal(server.unmatched.length, 1);
  assert.throws(() => {
    server.assertNoUnmatched();
  }, /GET \/unknown/);
  await assert.rejects(server.close(), /GET \/unknown/);
});

test('TC-906 the server listens on 127.0.0.1 with a random port and records every request', async (t) => {
  const server = await startFakeHttp([{ method: 'POST', path: '/items', status: 201, json: { id: 7 } }], t);
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const response = await fetch(`${server.url}/items?x=1&y=two`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test': 'yes' },
    body: JSON.stringify({ name: 'a' }),
  });
  assert.equal(response.status, 201);
  assert.equal(server.requests.length, 1);
  const request = server.requests[0];
  assert.ok(request);
  assert.equal(request.method, 'POST');
  assert.equal(request.path, '/items');
  assert.deepEqual(request.query, { x: '1', y: 'two' });
  assert.equal(request.headers['x-test'], 'yes');
  assert.equal(request.body, '{"name":"a"}');
  assert.deepEqual(request.json, { name: 'a' });
});

test('TC-906 path patterns with parameters, a star and a regular expression', async () => {
  const server = await startFakeHttp([
    { method: 'GET', path: '/repos/:owner/:name/pulls/:n', json: { kind: 'param' } },
    { method: 'GET', path: '/files/*', json: { kind: 'star' } },
    { method: 'GET', path: /^\/rx\/\d+$/, json: { kind: 'regex' } },
    { method: 'ANY', path: '/any', json: { kind: 'any' } },
  ]);
  assert.deepEqual(await (await fetch(`${server.url}/repos/o/r/pulls/5`)).json(), { kind: 'param' });
  assert.deepEqual(server.requests[0]?.params, { owner: 'o', name: 'r', n: '5' });
  assert.deepEqual(await (await fetch(`${server.url}/files/a/b/c.txt`)).json(), { kind: 'star' });
  assert.deepEqual(await (await fetch(`${server.url}/rx/42`)).json(), { kind: 'regex' });
  assert.deepEqual(await (await fetch(`${server.url}/any`, { method: 'DELETE' })).json(), { kind: 'any' });
  assert.equal((await fetch(`${server.url}/rx/abc`)).status, 404);
  assert.equal((await fetch(`${server.url}/repos/o/r/pulls`)).status, 404);
  assert.equal((await fetch(`${server.url}/repos/o/r/pulls/5`, { method: 'PUT' })).status, 404);
  assert.equal(server.unmatched.length, 3);
  await assert.rejects(server.close());
});

test('TC-906 a route can need query values, and a reply can come from a function', async (t) => {
  const server = await startFakeHttp([
    { method: 'GET', path: '/search', query: { q: 'a' }, json: { hit: 'a' } },
    { method: 'GET', path: '/search', reply: (request) => ({ json: { echo: request.query.q ?? null } }) },
  ], t);
  assert.deepEqual(await (await fetch(`${server.url}/search?q=a`)).json(), { hit: 'a' });
  assert.deepEqual(await (await fetch(`${server.url}/search?q=b`)).json(), { echo: 'b' });
});

test('TC-906 replies can be text, a fixture file or an empty body, and the last reply of a sequence repeats', async (t) => {
  const dir = await tempDir();
  await writeFile(join(dir, 'answer.json'), '{"from":"fixture"}');
  await writeFile(join(dir, 'note.txt'), 'plain text');
  const server = await startFakeHttp([
    { method: 'GET', path: '/text', body: 'hello', headers: { 'content-type': 'text/plain' } },
    { method: 'GET', path: '/fixture', fixture: join(dir, 'answer.json') },
    { method: 'GET', path: '/note', fixture: join(dir, 'note.txt') },
    { method: 'DELETE', path: '/empty', status: 204 },
    { method: 'GET', path: '/twice', sequence: [{ status: 500 }, { status: 200 }] },
  ], t);
  assert.equal(await (await fetch(`${server.url}/text`)).text(), 'hello');
  const fixture = await fetch(`${server.url}/fixture`);
  assert.equal(fixture.headers.get('content-type'), 'application/json');
  assert.deepEqual(await fixture.json(), { from: 'fixture' });
  const note = await fetch(`${server.url}/note`);
  assert.equal(note.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await note.text(), 'plain text');
  const empty = await fetch(`${server.url}/empty`, { method: 'DELETE' });
  assert.equal(empty.status, 204);
  assert.equal(await empty.text(), '');
  const statuses: number[] = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await fetch(`${server.url}/twice`)).status);
  assert.deepEqual(statuses, [500, 200, 200, 200]);
});

test('TC-906 a missing fixture file gives a 500 answer and the reply can wait', async (t) => {
  const server = await startFakeHttp([
    { method: 'GET', path: '/missing', fixture: '/no/such/file.json' },
    { method: 'GET', path: '/slow', delayMs: 20, json: {} },
  ], t);
  const missing = await fetch(`${server.url}/missing`);
  assert.equal(missing.status, 500);
  assert.match(await missing.text(), /no[\\/]such[\\/]file\.json/);
  const before = Date.now();
  await fetch(`${server.url}/slow`);
  assert.ok(Date.now() - before >= 15);
});

test('TC-906 addRoute adds a route and requestsTo filters the record', async (t) => {
  const server = await startFakeHttp([], t);
  server.addRoute({ method: 'GET', path: '/late', json: { late: true } });
  await fetch(`${server.url}/late`);
  await fetch(`${server.url}/late`);
  assert.equal(server.requestsTo('GET', '/late').length, 2);
  assert.equal(server.requestsTo('POST', '/late').length, 0);
  assert.equal(server.requestsTo('GET').length, 2);
});

test('TC-906 close with a test context runs after the test and a body that is not JSON gives no json', async (t) => {
  const server = await startFakeHttp([{ method: 'POST', path: '/raw', json: {} }], t);
  await fetch(`${server.url}/raw`, { method: 'POST', body: 'not json' });
  assert.equal(server.requests[0]?.json, undefined);
  assert.equal(server.requests[0]?.body, 'not json');
  await fetch(`${server.url}/raw`, { method: 'POST' });
  assert.equal(server.requests[1]?.body, '');
});

test('TC-906 a bad path or a reply function that throws gives a 500 answer and the server keeps working', async (t) => {
  const server = await startFakeHttp(
    [
      { method: 'GET', path: '/items/:id', json: { ok: true } },
      {
        method: 'GET',
        path: '/boom',
        reply: () => {
          throw new Error('broken reply function');
        },
      },
    ],
    t,
  );
  assert.equal((await fetch(`${server.url}/items/%zz`)).status, 500);
  assert.equal((await fetch(`${server.url}/boom`)).status, 500);
  assert.equal((await fetch(`${server.url}/items/7`)).status, 200);
});

test('TC-906 a path with a doubled slash is recorded as it is and does not match the short path', async (t) => {
  const server = await startFakeHttp([{ method: 'GET', path: '/x', json: {} }]);
  // The server is closed also when an assert fails. `close` throws here, because two requests had no route.
  t.after(() => server.close().catch(() => undefined));
  assert.equal((await fetch(`${server.url}//repos/x`)).status, 404);
  assert.equal((await fetch(`${server.url}//`)).status, 404);
  assert.deepEqual(server.unmatched.map((request) => request.path), ['//repos/x', '//']);
  await assert.rejects(server.close(), /GET \/\/repos\/x, GET \/\//);
});

test('TC-906 close ends the wait of a delayed answer, so no timer stays behind', async (t) => {
  let answered = false;
  const reply = {
    delayMs: 300,
    // The server reads the status when it writes the answer.
    get status() {
      answered = true;
      return 200;
    },
  };
  const server = await startFakeHttp([{ method: 'GET', path: '/slow', reply: () => reply }], t);
  const call = assert.rejects(fetch(`${server.url}/slow`));
  while (server.requests.length === 0) await sleep(5);
  await server.close();
  await call;
  await sleep(600);
  assert.equal(answered, false);
});
