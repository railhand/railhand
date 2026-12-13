import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { buildRecord, makeEngine } from './helpers.ts';

const DOWN = (): Promise<never> => Promise.reject(new OrchError('transient', 'The tracker is down'));

test('TC-845 a failing findStarts does not stop the active stories, the report names the error and the poll is marked as failed', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  const real = h.tracker.findStarts.bind(h.tracker);
  h.tracker.findStarts = DOWN;
  const report = await h.orch.tick();
  assert.deepEqual(report.stories, ['TASK-0002']);
  assert.match(report.pollError ?? '', /The tracker is down/);
  const failedPoll = h.orch.lastPoll;
  assert.ok(failedPoll);
  assert.equal(failedPoll.ok, false);
  h.tracker.findStarts = real;
  h.clock.advance(60_000);
  const next = await h.orch.tick();
  await h.orch.stop();
  assert.equal(next.pollError, undefined);
  const goodPoll = h.orch.lastPoll;
  assert.ok(goodPoll);
  assert.equal(goodPoll.ok, true);
});

test('TC-845 a start request of a person (`start <key>`) is handled in the tick where findStarts fails, and is not lost', async (t) => {
  const h = await makeEngine(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0910', title: 'Added by a person', owner: 'jdoe' }));
  await h.orch.start('TASK-0910', 'jdoe');
  h.tracker.findStarts = DOWN;
  const report = await h.orch.tick();
  await h.orch.stop();
  assert.equal(report.starts, 1);
  assert.equal((await h.state.load('TASK-0910'))?.owner, 'jdoe');
  assert.deepEqual(h.orch.pendingStarts, []);
});
