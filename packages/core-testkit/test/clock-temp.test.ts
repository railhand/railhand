import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { test } from 'node:test';
import { fixedClock, systemClock, tempDir } from '../src/index.ts';

test('TC-907 fixedClock gives the fixed time and advance moves it', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  assert.equal(clock.now().toISOString(), '2026-10-28T10:00:00.000Z');
  clock.advance(60000);
  assert.equal(clock.now().toISOString(), '2026-10-28T10:01:00.000Z');
});

test('TC-907 fixedClock rejects a text that is not a date', () => {
  assert.throws(() => fixedClock('not a date'), RangeError);
});

test('TC-907 now returns a new Date object each time', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  clock.now().setFullYear(2000);
  assert.equal(clock.now().getUTCFullYear(), 2026);
});

test('TC-907 advance ends all pending sleeps', async () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  let done = 0;
  const first = clock.sleep(5000).then(() => (done += 1));
  const second = clock.sleep(60000).then(() => (done += 1));
  await Promise.resolve();
  assert.equal(clock.pendingSleeps(), 2);
  assert.equal(done, 0);
  clock.advance(1);
  await Promise.all([first, second]);
  assert.equal(done, 2);
  assert.equal(clock.pendingSleeps(), 0);
});

test('TC-907 sleep with zero or negative time ends at once', async () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  await clock.sleep(0);
  await clock.sleep(-5);
  assert.equal(clock.pendingSleeps(), 0);
});

test('TC-907 sleep rejects when the signal aborts, also when it was aborted before', async () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const controller = new AbortController();
  const pending = clock.sleep(1000, controller.signal);
  controller.abort(new Error('stop'));
  await assert.rejects(pending, /stop/);
  assert.equal(clock.pendingSleeps(), 0);
  await assert.rejects(clock.sleep(1000, controller.signal), /stop/);
});

test('TC-907 systemClock sleeps for real time and stops on abort', async () => {
  const before = Date.now();
  await systemClock.sleep(5);
  assert.ok(Date.now() - before >= 4);
  assert.ok(Math.abs(systemClock.now().getTime() - Date.now()) < 1000);
  const controller = new AbortController();
  const pending = systemClock.sleep(60000, controller.signal);
  controller.abort();
  await assert.rejects(pending);
});

test('TC-907 tempDir makes a folder that is removed after the test that got it', async (t) => {
  let made = '';
  await t.test('inner', async (inner) => {
    made = await tempDir(inner);
    await access(made);
  });
  await assert.rejects(access(made));
});

test('TC-907 tempDir without a test context makes a different folder each time', async () => {
  const first = await tempDir();
  const second = await tempDir();
  assert.notEqual(first, second);
  await access(first);
  await access(second);
});
