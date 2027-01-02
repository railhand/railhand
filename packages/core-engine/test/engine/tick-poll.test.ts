import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStartRequest } from '@railhand/core-testkit';
import { buildRecord, makeEngine } from './helpers.ts';

test('a poll tick calls listChanged, first without a date, then with the time of the last good poll', async (t) => {
  const h = await makeEngine(t);
  await h.orch.tick();
  h.clock.advance(60_000);
  await h.orch.tick();
  h.clock.advance(60_000);
  await h.orch.tick();
  await h.orch.stop();
  const calls = h.tracker.calls.of('listChanged').map((call) => call.args[0] as string | undefined);
  assert.deepEqual(calls, [undefined, '2026-10-28T10:00:00.000Z', '2026-10-28T10:01:00.000Z']);
});

test('a tick without a poll and a dry run do not call listChanged', async (t) => {
  const h = await makeEngine(t);
  await h.orch.tick({ poll: false });
  await h.orch.stop();
  assert.equal(h.tracker.calls.of('listChanged').length, 0);
  const dry = await makeEngine(t, { dryRun: true, out: [] });
  await dry.orch.tick();
  await dry.orch.stop();
  assert.equal(dry.tracker.calls.of('listChanged').length, 0);
});

test('NFR-04 a story that the tracker accepted before the first save is found by the poll and gets its record', async (t) => {
  const h = await makeEngine(t);
  const key = await h.tracker.acceptStart(buildStartRequest({ title: 'Lost in a crash', owner: 'jdoe' }));
  assert.equal(await h.state.load(key), undefined);
  await h.orch.tick();
  await h.orch.stop();
  const record = await h.state.load(key);
  assert.ok(record);
  assert.equal(record.key, key);
  assert.equal(record.owner, 'jdoe');
  assert.equal(record.state, 'ANALYZING');
});

test('a story that has a record is not started again by the poll', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('ANALYZING'));
  const before = h.tracker.calls.of('acceptStart').length;
  await h.orch.tick();
  await h.orch.stop();
  assert.equal(h.tracker.calls.of('acceptStart').length, before);
});

test('in local mode every story that the poll gives is recovered, the tracker does the filtering', async (t) => {
  const h = await makeEngine(t);
  const key = await h.tracker.acceptStart(buildStartRequest({ title: 'Of another owner', owner: 'someone-else' }));
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load(key))?.owner, 'someone-else');
});

test('a failing listChanged does not fail the tick and the next poll asks again from the last good time', async (t) => {
  const h = await makeEngine(t);
  await h.orch.tick();
  const real = h.tracker.listChanged.bind(h.tracker);
  h.tracker.listChanged = () => Promise.reject(new Error('tracker is down'));
  h.clock.advance(60_000);
  const report = await h.orch.tick();
  assert.deepEqual(report.failedStories, []);
  h.tracker.listChanged = real;
  h.clock.advance(60_000);
  await h.orch.tick();
  await h.orch.stop();
  const calls = h.tracker.calls.of('listChanged').map((call) => call.args[0] as string | undefined);
  assert.deepEqual(calls, [undefined, '2026-10-28T10:00:00.000Z']);
});

test('a start that the poll recovers keeps the pull request URL of the issue links, so a pr-fix story has its repository', async (t) => {
  const h = await makeEngine(t);
  const url = 'https://github.yourcompany.example/yourcompany/sample/pull/1';
  const key = await h.tracker.acceptStart(buildStartRequest({ title: 'Fix the review comments', owner: 'jdoe', kind: 'pr-fix' }));
  const read = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (issueKey) => ({ ...(await read(issueKey)), links: [{ url, relation: 'pull request' }] });
  await h.orch.tick();
  await h.orch.stop();
  const record = await h.state.load(key);
  assert.deepEqual([record?.kind, record?.pullRequestUrl, record?.repository], ['pr-fix', url, 'github:yourcompany/sample']);
});

test('TC-2010 a start that the poll recovers keeps the repository of the issue', async (t) => {
  const h = await makeEngine(t);
  const key = await h.tracker.acceptStart(buildStartRequest({ title: 'Lost in a crash', owner: 'jdoe' }));
  const read = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (issueKey) => ({ ...(await read(issueKey)), repository: 'github:yourcompany/sample' });
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load(key))?.repository, 'github:yourcompany/sample');
});
