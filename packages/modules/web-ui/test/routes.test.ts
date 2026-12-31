import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError, type FailureDetails, type FailureRecord, type StorySummary } from '@railhand/core-api';
import { FakeControlApi } from '@railhand/core-testkit';
import { cookieOf, send, startHarness } from './helpers.ts';

const STORY: StorySummary = {
  key: 'PROJ-1',
  title: 'First story',
  kind: 'feature',
  state: 'SPEC_REVIEW',
  owner: 'local',
  attention: true,
  actsNext: 'You',
  updated: '2026-10-28T09:00:00Z',
  pullRequestUrls: [],
  openFailures: 0,
  parts: [],
};

const FAILURE: FailureRecord = {
  id: 'f-1',
  time: '2026-10-28T09:30:00Z',
  storyKey: 'PROJ-1',
  step: 'implement-part',
  what: 'error',
  kind: 'transient',
  message: 'Timeout',
  attempt: 1,
  status: 'retrying',
};

const DETAILS: FailureDetails = { ...FAILURE, logExcerpt: 'line 1', logPath: '/tmp/run.log', history: [] };

function fakeWithData(): FakeControlApi {
  const control = new FakeControlApi();
  control.listStories = (filter) => {
    control.calls.record('listStories', filter);
    return Promise.resolve([STORY]);
  };
  control.queue = () => Promise.resolve([{ position: 2, unit: 'PROJ-1:write-spec:1', reason: 'Waiting for a free slot', storyKey: 'PROJ-1' }]);
  control.listFailures = (filter) => {
    control.calls.record('listFailures', filter);
    return Promise.resolve(Array.from({ length: 250 }, (_unused, index) => ({ ...FAILURE, id: `f-${String(index)}` })));
  };
  control.getFailure = (id) => Promise.resolve(id === 'f-1' ? DETAILS : undefined);
  return control;
}

test('TC-1701 every route answers the expected JSON', async (t) => {
  const control = fakeWithData();
  const h = await startHarness(t, { control });
  await h.login();

  const health = await send(h.port, { path: '/health', headers: { Host: h.host } });
  assert.deepEqual(health.json(), { status: 'ok' });

  const page = await send(h.port, { path: '/', headers: { Host: h.host } });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'] ?? '', /text\/html/);
  const types: Record<string, RegExp> = {
    '/static/css/app.css': /text\/css/,
    '/static/js/app.js': /text\/javascript/,
    '/static/img/icon.svg': /image\/svg\+xml/,
    '/favicon.ico': /image\/(x-icon|vnd\.microsoft\.icon)/,
    '/apple-touch-icon.png': /image\/png/,
    '/static/img/icon-192.png': /image\/png/,
    '/static/img/icon-512.png': /image\/png/,
    '/manifest.webmanifest': /application\/manifest\+json/,
  };
  for (const [path, type] of Object.entries(types)) {
    const response = await send(h.port, { path, headers: { Host: h.host } });
    assert.equal(response.status, 200, path);
    assert.match(response.headers['content-type'] ?? '', type, path);
  }

  const issues = (await h.api('GET', '/api/issues')).json() as { issues: StorySummary[] };
  assert.equal(issues.issues[0]?.key, 'PROJ-1');
  assert.deepEqual(issues.issues[0].queue, { position: 2, reason: 'Waiting for a free slot' });

  const mine = await h.api('GET', '/api/issues?mine=1&attention=1');
  assert.equal(mine.status, 200);
  assert.deepEqual(control.calls.of('listStories').at(-1)?.args, [{ attention: true, owner: 'local' }]);

  const added = await h.api('POST', '/api/issues', { input: 'PROJ-9' });
  assert.deepEqual(added.json(), { message: 'Added PROJ-9' });
  for (const action of ['check', 'cancel', 'resume']) {
    assert.equal((await h.api('POST', `/api/issues/PROJ-1/${action}`)).status, 200, action);
  }
  assert.deepEqual(control.calls.of('act').map((call) => call.args[1]), ['check', 'cancel', 'resume']);
  assert.equal((await h.api('POST', '/api/issues/PROJ-1/explode')).status, 404);
  assert.equal((await h.api('POST', '/api/kill-switch', { on: true })).json().killSwitch, true);
  assert.equal(control.killSwitch, true);
  assert.equal((await h.api('POST', '/api/kill-switch', { on: 'yes' })).status, 400);

  const failures = (await h.api('GET', '/api/failures?open=true&story=PROJ-1&since=24')).json() as { failures: unknown[] };
  assert.equal(failures.failures.length, 200);
  assert.deepEqual(control.calls.of('listFailures').at(-1)?.args, [{ open: true, story: 'PROJ-1', sinceHours: 24 }]);
  assert.equal((await h.api('GET', '/api/failures?since=abc')).status, 400);
  assert.equal((await h.api('GET', '/api/failures?story=bad%20key')).status, 400);
  assert.equal((await h.api('GET', '/api/failures/f-1')).json().logExcerpt, 'line 1');
  assert.equal((await h.api('GET', '/api/failures/missing')).status, 404);

  const status = (await h.api('GET', '/api/status')).json();
  assert.equal(typeof status.csrfToken, 'string');
  assert.equal(status.killSwitch, true);
});

test('TC-1701 unknown routes, traversal, wrong methods and a big body', async (t) => {
  const h = await startHarness(t);
  await h.login();
  const unknown = await h.api('GET', '/nothing');
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.json(), { error: 'not found' });
  for (const path of ['/static/../x', '/static/%2e%2e/x', '/static/js/../../package.json', '/static/', '/static/js/nothing.js']) {
    const answer = await send(h.port, { path, headers: { Host: h.host } });
    assert.equal(answer.status, 404, path);
    assert.deepEqual(answer.json(), { error: 'not found' });
  }
  const wrong = await h.api('DELETE', '/api/issues');
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.allow, 'GET, POST');
  assert.equal((await h.api('POST', '/health')).status, 405);
  const big = await h.api('POST', '/api/issues', { input: 'x'.repeat(65 * 1024) });
  assert.equal(big.status, 413);
  assert.equal((await h.api('POST', '/api/issues', { input: 'x'.repeat(2500) })).status, 400);
  assert.equal((await h.api('POST', '/api/issues', { input: 'a\nb' })).status, 400);
  assert.equal((await h.api('POST', '/api/issues', { input: 5 })).status, 400);
  const broken = await send(h.port, {
    method: 'POST',
    path: '/api/issues',
    headers: { Host: h.host, Cookie: h.cookie, Origin: h.origin, 'X-CSRF-Token': h.csrf },
    body: '{not json',
  });
  assert.equal(broken.status, 400);
  assert.equal((await send(h.port, { path: 'http://evil.example/', headers: { Host: h.host } })).status, 400);
  // WHATWG URL reads `\` as `/`, so these targets cannot be parsed. This is a bad request, not an internal error.
  for (const path of ['/\\', '/\\[']) assert.equal((await send(h.port, { path, headers: { Host: h.host } })).status, 400, path);
  assert.equal(h.ctx.logs.some((entry) => entry.level === 'error'), false);
});

test('TC-1701 a hanging control API ends with 503 after the timeout, and a failing one with 502', async (t) => {
  const control = new FakeControlApi();
  control.status = () => new Promise(() => undefined);
  const h = await startHarness(t, { control, requestTimeoutMs: 300 });
  const page = await send(h.port, { path: '/', headers: { Host: h.host } });
  h.cookie = cookieOf(page);
  const slow = await h.api('GET', '/api/status');
  assert.equal(slow.status, 503);
  control.status = () => Promise.reject(new Error('secret detail'));
  const failed = await h.api('GET', '/api/status');
  assert.equal(failed.status, 502);
  assert.doesNotMatch(failed.text, /secret detail/);
});

test('TC-1702 every response has the security headers of AC-1701.3', async (t) => {
  const h = await startHarness(t);
  await h.login();
  const answers = [
    await send(h.port, { path: '/', headers: { Host: h.host } }),
    await send(h.port, { path: '/static/css/app.css', headers: { Host: h.host } }),
    await h.api('GET', '/api/status'),
    await h.api('GET', '/api/nothing'),
    await h.api('POST', '/api/issues', { input: 'x' }, { Origin: 'http://evil.example' }),
    await send(h.port, { path: '/health', headers: { Host: 'evil.example' } }),
  ];
  for (const answer of answers) {
    assert.match(String(answer.headers['content-security-policy']), /^default-src 'self'/);
    assert.equal(answer.headers['x-content-type-options'], 'nosniff');
    assert.equal(answer.headers['referrer-policy'], 'no-referrer');
    assert.equal(answer.headers['x-frame-options'], 'DENY');
    assert.equal(answer.headers['content-security-policy'], "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    assert.equal(answer.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(answer.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(answer.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()');
    // Without `Secure` cookies there is no HSTS. The service mode test of the login checks the other case.
    assert.equal(answer.headers['strict-transport-security'], undefined);
  }
});

test('TC-1711 a rejected add issue gives 400 with the plain text and an audit event with the user', async (t) => {
  const control = new FakeControlApi();
  control.addIssue = () => Promise.reject(new OrchError('permanent', 'No permission to edit PROJ-1234', { system: 'jira' }));
  const h = await startHarness(t, { control });
  await h.login();
  const answer = await h.api('POST', '/api/issues', { input: 'PROJ-1234' });
  assert.equal(answer.status, 400);
  assert.deepEqual(answer.json(), { error: 'No permission to edit PROJ-1234' });
  const audit = h.ctx.logs.filter((entry) => entry.message === 'audit');
  const failed = audit.find((entry) => entry.fields?.action === 'add-issue');
  assert.ok(failed);
  assert.equal(failed.fields?.userId, 'local');
  assert.equal(failed.fields.ok, false);
});

test('an error that is not an OrchError gives a fixed 400 text, and the detail is only in the audit log', async (t) => {
  const control = new FakeControlApi();
  control.addIssue = () => Promise.reject(new Error('ENOENT: no such file /srv/secret/story.md'));
  control.setKillSwitch = () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
  const h = await startHarness(t, { control });
  await h.login();
  const added = await h.api('POST', '/api/issues', { input: 'PROJ-1234' });
  assert.equal(added.status, 400);
  assert.deepEqual(added.json(), { error: 'The action failed' });
  const killed = await h.api('POST', '/api/kill-switch', { on: true });
  assert.equal(killed.status, 400);
  assert.deepEqual(killed.json(), { error: 'The action failed' });
  const details = h.ctx.logs.filter((entry) => entry.message === 'audit').map((entry) => String(entry.fields?.detail));
  assert.deepEqual(details, ['ENOENT: no such file /srv/secret/story.md', 'connect ECONNREFUSED 10.0.0.5:5432']);
});

test('TC-1711 every action is audited with the logged-in user', async (t) => {
  const h = await startHarness(t);
  await h.login();
  await h.api('POST', '/api/issues', { input: 'PROJ-2' });
  await h.api('POST', '/api/issues/PROJ-2/cancel');
  await h.api('POST', '/api/kill-switch', { on: true });
  const actions = h.ctx.logs.filter((entry) => entry.message === 'audit').map((entry) => `${String(entry.fields?.action)}:${String(entry.fields?.userName)}`);
  assert.deepEqual(actions, ['add-issue:Local user', 'issue-cancel:Local user', 'kill-switch-on:Local user']);
});
