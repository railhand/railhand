import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { buildRecord, makeEngine } from './helpers.ts';

const DOWN = (): Promise<never> => Promise.reject(new OrchError('transient', 'The tracker is down'));

/** The poll of changed stories also recovers an issue that has no record. These tests look at the queued request only. */
async function engineWithoutRecovery(t: Parameters<typeof makeEngine>[0]): ReturnType<typeof makeEngine> {
  const h = await makeEngine(t);
  h.tracker.listChanged = () => Promise.resolve([]);
  return h;
}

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

test('TC-368 a start request is tried again after acceptStart failed once, at the next poll and not in a loop', async (t) => {
  const h = await engineWithoutRecovery(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0911', owner: 'jdoe' }));
  const accept = h.tracker.acceptStart.bind(h.tracker);
  let tries = 0;
  h.tracker.acceptStart = (request) => {
    tries += 1;
    return tries === 1 ? DOWN() : accept(request);
  };
  await h.orch.start('TASK-0911', 'jdoe');
  await h.orch.tick();
  await h.orch.settled();
  assert.equal(tries, 1, 'the tick that the failure woke does not try again');
  assert.equal(h.orch.pendingStarts.length, 1);
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load('TASK-0911'))?.owner, 'jdoe');
  assert.deepEqual(h.orch.pendingStarts, []);
});

test('TC-368 a start is not accepted while the issue cannot be read, so a closed issue is never started', async (t) => {
  const h = await engineWithoutRecovery(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0912', owner: 'jdoe' }));
  await h.orch.start('TASK-0912', 'jdoe');
  await h.tracker.closeSubTask('TASK-0912');
  const read = h.tracker.readIssue.bind(h.tracker);
  let fail = true;
  h.tracker.readIssue = (key) => (fail ? DOWN() : read(key));
  await h.orch.tick();
  assert.equal(await h.state.load('TASK-0912'), undefined);
  assert.equal(h.orch.pendingStarts.length, 1, 'the request is kept');
  fail = false;
  await h.orch.tick();
  await h.orch.stop();
  assert.equal(await h.state.load('TASK-0912'), undefined);
  assert.deepEqual(h.orch.pendingStarts, []);
});

test('TC-368 a start request that fails with a permanent error is given up', async (t) => {
  const h = await engineWithoutRecovery(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0913', owner: 'jdoe' }));
  h.tracker.acceptStart = () => Promise.reject(new OrchError('permanent', 'No permission', { system: 'atlassian' }));
  await h.orch.start('TASK-0913', 'jdoe');
  await h.orch.tick();
  await h.orch.stop();
  assert.deepEqual(h.orch.pendingStarts, []);
});
