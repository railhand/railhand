import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixtureRoute, makeHost, REPO, REPO_PATH } from './helpers.ts';

const SHA = '6dcb09b5b57875f334f61aebed695e2e4193db5e';
const checkRoutes = [
  fixtureRoute('GET', `${REPO_PATH}/commits/${SHA}/check-runs`, 'check-runs.json'),
  fixtureRoute('GET', `${REPO_PATH}/commits/${SHA}/status`, 'combined-status.json'),
];

test('TC-1207 listChecks merges check runs and commit statuses', async (t) => {
  const { host } = await makeHost(t, checkRoutes);
  const checks = await host.listChecks(REPO, SHA);
  assert.equal(checks.length, 2);
  assert.deepEqual(checks[0], {
    id: '4',
    name: 'build',
    status: 'completed',
    conclusion: 'failure',
    url: 'https://github.com/yourcompany-oss/demo-service/actions/runs/9001/job/4',
    source: 'check-run',
  });
  assert.equal(checks[1]?.name, 'ci/legacy-ci');
  assert.equal(checks[1].status, 'in_progress');
  assert.equal(checks[1].source, 'status');
  assert.equal(checks[1].url, 'https://ci.yourcompany.example/builds/55');
});

test('TC-1207 status states map to a conclusion', async (t) => {
  const { host } = await makeHost(t, [
    { method: 'GET', path: `${REPO_PATH}/commits/s/check-runs`, json: { total_count: 0, check_runs: [] } },
    {
      method: 'GET',
      path: `${REPO_PATH}/commits/s/status`,
      json: { statuses: [{ id: 1, context: 'a', state: 'success' }, { id: 2, context: 'b', state: 'error' }, { id: 3, context: 'c', state: 'failure' }] },
    },
  ]);
  const checks = await host.listChecks(REPO, 's');
  assert.deepEqual(checks.map((check) => check.conclusion), ['success', 'failure', 'failure']);
  assert.ok(checks.every((check) => check.status === 'completed'));
});

test('TC-1207 a conclusion that the module does not know is neutral', async (t) => {
  const run = { id: 1, name: 'build', status: 'completed', conclusion: 'a-new-value' };
  const { host } = await makeHost(t, [
    { method: 'GET', path: `${REPO_PATH}/commits/s/check-runs`, json: { total_count: 1, check_runs: [run] } },
    { method: 'GET', path: `${REPO_PATH}/commits/s/status`, json: { statuses: [] } },
  ]);
  assert.equal((await host.listChecks(REPO, 's'))[0]?.conclusion, 'neutral');
});

test('TC-1207 readCheckLog returns the last lines of a GitHub Actions job log', async (t) => {
  const log = Array.from({ length: 500 }, (_unused, index) => `line ${String(index + 1)}`).join('\n');
  const { host, server } = await makeHost(t, [{ method: 'GET', path: `${REPO_PATH}/actions/jobs/4/logs`, body: log }, ...checkRoutes]);
  const [check] = await host.listChecks(REPO, SHA);
  assert.ok(check);
  const text = await host.readCheckLog(REPO, check, 200);
  const lines = text.split('\n');
  assert.equal(lines.length, 200);
  assert.equal(lines[0], 'line 301');
  assert.equal(lines[199], 'line 500');
  assert.equal(server.requestsTo('GET', `${REPO_PATH}/actions/jobs/4/logs`).length, 1);
  assert.equal(await host.readCheckLog(REPO, check, 0), '');
});

test('TC-1207 readCheckLog gives an empty text for other CI systems and for logs that are gone', async (t) => {
  const { host } = await makeHost(t, [{ method: 'GET', path: `${REPO_PATH}/actions/jobs/4/logs`, status: 410, json: { message: 'Gone' } }, ...checkRoutes]);
  const [run, status] = await host.listChecks(REPO, SHA);
  assert.ok(run && status);
  assert.equal(await host.readCheckLog(REPO, status, 50), '');
  assert.equal(await host.readCheckLog(REPO, { ...run, url: 'https://ci.yourcompany.example/b/1' }, 50), '');
  assert.equal(await host.readCheckLog(REPO, run, 50), '');
});

test('TC-1218 a check run answer without a list is a permanent error and not a TypeError', async (t) => {
  const { host } = await makeHost(t, [
    { method: 'GET', path: `${REPO_PATH}/commits/s/check-runs`, json: { message: 'odd' } },
    { method: 'GET', path: `${REPO_PATH}/commits/s/status`, json: { statuses: [] } },
  ]);
  await assert.rejects(host.listChecks(REPO, 's'), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('not a list'));
});

test('TC-1218 an answer that is not JSON is a permanent error and not a SyntaxError', async (t) => {
  const { host } = await makeHost(t, [
    { method: 'GET', path: `${REPO_PATH}/commits/s/check-runs`, body: '<html>proxy</html>' },
    { method: 'GET', path: `${REPO_PATH}/commits/s/status`, json: { statuses: [] } },
  ]);
  await assert.rejects(host.listChecks(REPO, 's'), (error: Error & { kind?: string }) => error.kind === 'permanent');
});

test('readCheckLog encodes the job ID when the URL has no job segment', async (t) => {
  const { host, server } = await makeHost(t, [{ method: 'GET', path: `${REPO_PATH}/actions/jobs/..%2Fsecret/logs`, body: 'ok' }]);
  const check = {
    id: '../secret',
    name: 'build',
    status: 'completed' as const,
    url: 'https://github.com/yourcompany-oss/demo-service/actions/runs/9001',
    source: 'check-run' as const,
  };
  assert.equal(await host.readCheckLog(REPO, check, 10), 'ok');
  assert.equal(server.requestsTo('GET', `${REPO_PATH}/actions/jobs/..%2Fsecret/logs`).length, 1);
});

const LOG_PATH = `${REPO_PATH}/actions/jobs/4/logs`;

test('a second read of the same job log sends no request', async (t) => {
  const { host, server } = await makeHost(t, [{ method: 'GET', path: LOG_PATH, body: 'one\ntwo\nthree\n' }, ...checkRoutes]);
  const [check] = await host.listChecks(REPO, SHA);
  assert.ok(check);
  assert.equal(await host.readCheckLog(REPO, check, 2), 'two\nthree');
  assert.equal(await host.readCheckLog(REPO, check, 2), 'two\nthree');
  assert.equal(server.requestsTo('GET', LOG_PATH).length, 1);
  // More lines are not in the kept text, so the log is read again.
  assert.equal(await host.readCheckLog(REPO, check, 3), 'one\ntwo\nthree');
  assert.equal(server.requestsTo('GET', LOG_PATH).length, 2);
});

test('a log that is not there yet, and the log of a job that still runs, are read again', async (t) => {
  const route = { method: 'GET', path: LOG_PATH, sequence: [{ status: 404, json: {} }, { body: 'first' }, { body: 'first\nsecond' }] };
  const { host } = await makeHost(t, [route, ...checkRoutes]);
  const [check] = await host.listChecks(REPO, SHA);
  assert.ok(check);
  const running = { ...check, status: 'in_progress' as const };
  assert.equal(await host.readCheckLog(REPO, check, 10), '');
  assert.equal(await host.readCheckLog(REPO, running, 10), 'first');
  assert.equal(await host.readCheckLog(REPO, running, 10), 'first\nsecond');
});
