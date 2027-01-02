import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { decideLead } from '../../src/lead/decide.ts';
import type { LeadAction } from '../../src/lead/types.ts';
import { resumedMarker } from '../../src/workflow/part-helpers.ts';
import { buildPartRecord, buildRecord } from '../builders.ts';
import { failureOf, snapOf, started, storyOf, unitOf } from './helpers.ts';
import { makeLeadHarness } from './harness.ts';

test('a block that runs again after a kill (decision saved, state not changed) sends the notification once', async (t) => {
  const h = await makeLeadHarness(t);
  const failure = failureOf({ kind: 'permanent', state: 'IMPLEMENTING' });
  const block = { type: 'block' as const, storyKey: 'TASK-0001', rule: 'LEAD-PERMANENT' as const, reason: 'A permanent error.', reportBy: 'template' as const, failure, inputs: {} };
  await h.run([block]);
  assert.equal(h.notifier.ofKind('blocked').length, 1);
  const saved = await h.record();
  await h.save({ ...saved, state: 'IMPLEMENTING', decisions: saved.decisions.map((decision) => ({ ...decision, applied: false })) });
  await h.run([block]);
  assert.equal(h.notifier.ofKind('blocked').length, 1, 'the key of the first run is found again');
});

test('two parts that are blocked without a failure give two notifications, and a block after a resume gives a new one', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [1, 2].map((number) => buildPartRecord({ number, state: 'CODING', subTaskKey: `TASK-0001-0${String(number)}` })) });
  const h = await makeLeadHarness(t, record);
  for (const number of [1, 2]) await h.tracker.upsertSubTask('TASK-0001', buildSubTaskInput(number));
  const block = (partNumber: number): LeadAction => ({ type: 'block', storyKey: 'TASK-0001', partNumber, rule: 'LEAD-NO-PROGRESS', reason: 'no-progress: the same finding came back', reportBy: 'template', inputs: {} });
  await h.run([block(1), block(2)]);
  assert.equal(h.notifier.ofKind('blocked').length, 2);
  // `resume` puts the part back and saves its marker. The history of the story does not change.
  const saved = await h.record();
  const first = saved.parts[0];
  assert.ok(first);
  first.state = 'CODING';
  delete first.stateBefore;
  saved.handled.commentIds.push(resumedMarker(saved, 1));
  await h.save(saved);
  await h.run([block(1)]);
  assert.equal(h.notifier.ofKind('blocked').length, 3);
  assert.equal((await h.record()).decisions.length, 3);
});

test('a block for the restart limit starts the count of the unit again, so a resume can run it', async (t) => {
  const unit = 'TASK-0001-01:implement-part:1';
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'CODING', subTaskKey: 'TASK-0001-01' })] });
  record.counters.restarts = { [unit]: 2 };
  const h = await makeLeadHarness(t, record);
  await h.tracker.upsertSubTask('TASK-0001', buildSubTaskInput(1));
  await h.run([{ type: 'block', storyKey: 'TASK-0001', partNumber: 1, rule: 'LEAD-RESTART-LIMIT', reason: 'restart-limit: stopped 3 times', reportBy: 'template', inputs: { unit, restarts: 3 } }]);
  const blocked = await h.record();
  assert.equal(blocked.parts[0]?.state, 'BLOCKED');
  assert.deepEqual(blocked.counters.restarts, {});
  // After `resume` the unit that the process still knows as stopped starts again.
  const story = storyOf({ counters: blocked.counters });
  const actions = decideLead(snapOf({ stories: [story], ready: [unitOf({ id: unit, partNumber: 1, orphan: true })] }), h.cfg, h.clock.now());
  assert.deepEqual(started(actions), [unit]);
});

test('TC-2012 the block notification of the Team Lead names the part, and none for the whole story', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 2, state: 'CODING', subTaskKey: 'TASK-0001-02' })] });
  const h = await makeLeadHarness(t, record);
  await h.tracker.upsertSubTask('TASK-0001', buildSubTaskInput(2));
  const block = { type: 'block' as const, storyKey: 'TASK-0001', rule: 'LEAD-NO-PROGRESS' as const, reason: 'no-progress', reportBy: 'template' as const, inputs: {} };
  await h.run([{ ...block, partNumber: 2 }]);
  await h.run([{ ...block, reason: 'the story cannot go on', failure: failureOf({ kind: 'permanent', state: 'IMPLEMENTING' }) }]);
  assert.deepEqual(h.notifier.ofKind('blocked').map((notification) => notification.part), [2, undefined]);
});
