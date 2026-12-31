import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { buildRecord } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import { KEY, partOf, setupStory } from './part-setup.ts';
import type { Harness } from './harness.ts';
import type { Action } from '../../src/workflow/actions.ts';

/** Makes the next `count` status writes fail with HTTP 503. */
function failStatus(h: Harness, count = 1): void {
  const original = h.tracker.setStatus.bind(h.tracker);
  let left = count;
  h.tracker.setStatus = (key, target) => {
    if (left === 0) return original(key, target);
    left -= 1;
    return Promise.reject(new OrchError('transient', 'HTTP 503', { system: 'atlassian' }));
  };
}

const change = (to: 'BLOCKED' | 'ANALYZING', reason: string, id: string): Action => ({ kind: 'set-state', storyKey: KEY, to, ...(to === 'BLOCKED' ? { stateBefore: 'ANALYZING' as const } : {}), reason, idempotencyKey: id });

async function started(t: TestContext): Promise<Harness> {
  const h = await makeHarness(t);
  await h.start(featureStart());
  h.tracker.calls.calls.length = 0;
  return h;
}

const statuses = (h: Harness): unknown[] => h.tracker.calls.of('setStatus').map((call) => call.args[1]);
const cleared = (h: Harness): number => h.tracker.calls.of('clearRequest').length;

test('TC-369 a status write that failed is sent again at a later tick', async (t) => {
  const h = await started(t);
  failStatus(h);
  const report = await h.executor.execute([change('BLOCKED', 'The same failure', 'k1')]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.deepEqual(statuses(h), []);
  // No Team Lead decides on a blocked story, so the write waits a short time before it runs again.
  h.clock.advance(10_000);
  await h.tick(KEY);
  assert.deepEqual(statuses(h), ['BLOCKED']);
  const record = await h.record(KEY);
  assert.equal(record.expected.status, 'BLOCKED');
  assert.deepEqual(record.due, []);
  assert.equal(record.history.at(-1)?.reason, 'The same failure', 'the sync is no new step of the history');
  assert.deepEqual((await h.tick(KEY)).actions, []);
});

test('TC-369 a resume request is cleared after the status write that failed was done, not before', async (t) => {
  const h = await started(t);
  await h.executor.execute([change('BLOCKED', 'a limit', 'k1')]);
  h.tracker.pushSignal(KEY, { kind: 'resume', at: h.clock.now().toISOString() });
  failStatus(h);
  await h.tick(KEY);
  assert.equal((await h.record(KEY)).state, 'ANALYZING');
  assert.equal(cleared(h), 0, 'the status is not in the tracker yet (AC-317.3)');
  const { actions } = await h.tick(KEY);
  assert.ok(actions.some((action) => action.kind === 'set-state' && action.sync === true));
  assert.equal(statuses(h).at(-1), 'ANALYZING');
  assert.equal(cleared(h), 1);
  assert.deepEqual((await h.record(KEY)).due, []);
});

test('TC-369 a used resume request does not resume a later block, and a new resume does', async (t) => {
  const h = await started(t);
  await h.executor.execute([change('BLOCKED', 'a limit', 'k1')]);
  h.tracker.pushSignal(KEY, { kind: 'resume', at: h.clock.now().toISOString() });
  failStatus(h, 2);
  await h.tick(KEY);
  h.clock.advance(60_000);
  // The story blocks again before the status of the resume was written, and that write fails too.
  await h.executor.execute([change('BLOCKED', 'a second limit', 'k2')]);
  h.clock.advance(60_000);
  await h.tick(KEY);
  const blocked = await h.record(KEY);
  assert.equal(blocked.state, 'BLOCKED', 'the old request must not resume the new block');
  assert.equal(statuses(h).at(-1), 'BLOCKED');
  assert.equal(cleared(h), 1);
  assert.deepEqual(blocked.due, []);
  h.tracker.clearSignals(KEY);
  h.tracker.pushSignal(KEY, { kind: 'resume', at: h.clock.now().toISOString() });
  await h.tick(KEY);
  assert.equal((await h.record(KEY)).state, 'ANALYZING');
});

test('TC-369 a failed status write of a sub-task is sent again with the status of the part', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'CODING' })]);
  failStatus(h);
  await h.executor.execute([{ kind: 'set-part-state', storyKey: KEY, part: 1, to: 'BLOCKED', stateBefore: 'CODING', reason: 'the gates failed', idempotencyKey: 'p1' }]);
  await h.tick(KEY);
  assert.deepEqual(h.tracker.calls.of('setStatus').map((call) => call.args), [[`${KEY}-01`, 'BLOCKED']]);
  const record = await h.record(KEY);
  assert.deepEqual([record.parts[0]?.stateBefore, record.parts[0]?.expected?.status], ['CODING', 'BLOCKED']);
  assert.deepEqual(record.due, []);
});

test('TC-369 a used resume request does not resume a part that blocked after it', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [partOf(1, { state: 'BLOCKED', stateBefore: 'CODING' })] });
  record.due = [{ unit: `${KEY}:used-request`, time: '2026-10-28T10:00:00.000Z' }, { unit: `${KEY}-01:blocked-later`, time: '2026-10-28T10:00:00.000Z' }];
  const h = await makeHarness(t);
  await h.start(featureStart());
  await h.state.save({ ...record, revision: (await h.record(KEY)).revision });
  await h.tracker.upsertSubTask(KEY, { number: 1, title: 'Add endpoint', description: 'd', state: 'BLOCKED', specHash: 'h', requirementIds: [], dependsOn: [] });
  h.tracker.pushSignal(KEY, { kind: 'resume', at: '2026-10-28T09:00:00.000Z' });
  const { actions } = await h.tick(KEY);
  assert.ok(!actions.some((action) => action.kind === 'set-part-state' && action.reason === 'resume'));
});

test('TC-369 a removed sub-task keeps no open status write, so a later sync cannot reopen it', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'CODING' })]);
  failStatus(h);
  await h.executor.execute([{ kind: 'set-part-state', storyKey: KEY, part: 1, to: 'BLOCKED', stateBefore: 'CODING', reason: 'the gates failed', idempotencyKey: 'p1' }]);
  await h.executor.execute([{ kind: 'close-subtask', storyKey: KEY, part: 1, idempotencyKey: 'c1' }]);
  assert.deepEqual((await h.record(KEY)).due, []);
  assert.deepEqual(h.executor.openStatusStories(), []);
});

test('TC-369 a used resume request does not review a story again that was reviewed after it, when no status write worked', async (t) => {
  const h = await started(t);
  const reviewDone: Action = { kind: 'set-state', storyKey: KEY, to: 'REVIEWED', reason: 'review done', idempotencyKey: 'r1' };
  await h.executor.execute([reviewDone]);
  h.tracker.pushSignal(KEY, { kind: 'resume', at: h.clock.now().toISOString() });
  failStatus(h, 2);
  await h.tick(KEY);
  assert.equal((await h.record(KEY)).state, 'ANALYZING');
  h.clock.advance(60_000);
  await h.executor.execute([{ ...reviewDone, idempotencyKey: 'r2' }]);
  h.clock.advance(60_000);
  await h.tick(KEY);
  assert.equal((await h.record(KEY)).state, 'REVIEWED', 'the old request must not review again');
  assert.equal(cleared(h), 1);
  assert.deepEqual((await h.record(KEY)).due, []);
});
