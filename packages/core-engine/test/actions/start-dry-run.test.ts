import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSpec, buildRecord, buildObs, gate1, gatesDone, unitDone, KEY } from '../builders.ts';
import { decide } from '../../src/workflow/decide.ts';
import { featureStart, makeHarness } from './harness.ts';

const KEY1 = 'TASK-0001';

test('TC-303 a start request makes one record in ANALYZING, the same request again logs duplicate-start', async (t) => {
  const h = await makeHarness(t);
  const request = featureStart();
  const first = await h.start(request);
  assert.deepEqual(first.actions.map((action) => action.kind), ['accept-start']);
  const record = await h.record(KEY1);
  assert.equal(record.state, 'ANALYZING');
  assert.equal(record.owner, 'jdoe');
  assert.equal(record.repository, 'github:yourcompany/sample');
  assert.equal(record.expected.status, 'ANALYZING');
  assert.equal(h.tracker.calls.of('setStatus').length, 1);
  const second = await h.start({ ...request, key: KEY1 });
  assert.deepEqual(second.actions.map((action) => action.kind), ['log']);
  assert.equal(h.state.size, 1);
  assert.equal(h.tracker.calls.of('acceptStart').length, 1);
  const events = await h.log(KEY1);
  assert.deepEqual(events.map((event) => event.kind), ['external-write', 'start', 'external-write', 'duplicate-start']);
  assert.deepEqual([events[0]?.action, events[0]?.user], ['accept-start', 'jdoe']);
});

test('TC-303 the executor itself ignores an accept-start for a story that has a record', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const request = featureStart({ key: KEY1 });
  const report = await h.executor.execute([{ kind: 'accept-start', request, owner: 'jdoe', idempotencyKey: 'k' }]);
  assert.equal(report.executed, 1);
  assert.equal(h.tracker.calls.of('acceptStart').length, 1);
  assert.equal((await h.log(KEY1)).at(-1)?.kind, 'duplicate-start');
});

test('TC-304 an issue in a final status is not started and gets one message with the reason', async (t) => {
  const h = await makeHarness(t);
  const key = await h.tracker.acceptStart(featureStart({ ref: 'closed.md' }));
  await h.tracker.setStatus(key, 'DONE');
  const before = h.tracker.calls.of('postMessage').length;
  const request = featureStart({ key });
  await h.start(request);
  await h.start(request);
  assert.equal(h.state.size, 0);
  assert.equal(h.tracker.calls.of('postMessage').length - before, 2);
  const comments = (await h.tracker.readIssue(key)).comments;
  assert.equal(comments.length, 1);
  assert.match(comments[0]?.body ?? '', /final status "DONE"/);
});

test('TC-305 in local mode the engine filters no start by its owner, the tracker already gives only the stories of the user', async (t) => {
  const h = await makeHarness(t);
  const mine = await h.start(featureStart({ ref: 'mine.md', owner: 'jdoe' }));
  const other = await h.start(featureStart({ ref: 'other.md', owner: 'other' }));
  assert.equal(mine.actions.length, 1);
  assert.equal(other.actions.length, 1);
  assert.equal(h.state.size, 2);
  assert.equal(h.tracker.calls.of('acceptStart').length, 2);
});

test('TC-341 in service mode the owner is the user who added the start label', async (t) => {
  const h = await makeHarness(t, { config: { mode: 'service' } });
  await h.start(featureStart({ ref: 'issue-1', owner: 'asmith' }));
  assert.equal((await h.record(KEY1)).owner, 'asmith');
  await h.start(featureStart({ ref: 'issue-2', owner: 'other' }));
  assert.equal(h.state.size, 2);
});

test('TC-302 a dry run prints each action as one JSON line and calls no write method', async (t) => {
  const h = await makeHarness(t, { dryRun: true });
  const record = buildRecord('SPEC_DRAFTING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  const outcomes = [unitDone('write-spec', buildSpec()), gatesDone([gate1('PASSED')])];
  const actions = decide(record, buildObs({ outcomes }), h.cfg, h.clock.now());
  assert.deepEqual(actions.map((action) => action.kind), ['publish-spec', 'notify', 'set-state']);
  const report = await h.executor.execute([...actions, { kind: 'accept-start', request: featureStart(), owner: 'jdoe', idempotencyKey: 'k' }]);
  assert.equal(report.executed, 4);
  assert.equal(h.out.length, 4);
  assert.deepEqual(h.out.slice(0, 3).map((line) => JSON.parse(line) as unknown), JSON.parse(JSON.stringify(actions)) as unknown[]);
  assert.equal((JSON.parse(h.out[3] ?? '{}') as { kind: string }).kind, 'accept-start');
  for (const fake of [h.tracker, h.docs, h.notifier, h.state, h.units, h.gates, h.knowledge]) assert.deepEqual(fake.calls.methods, []);
});

test('TC-301 the executor does not change the actions that it gets', async (t) => {
  const h = await makeHarness(t, { dryRun: true });
  const actions = decide(buildRecord('SPEC_REVIEW'), buildObs({ review: { decision: 'approved', comments: [] }, spec: buildSpec() }), h.cfg, h.clock.now());
  const copy = structuredClone(actions);
  await h.executor.execute(actions);
  assert.deepEqual(actions, copy);
});
