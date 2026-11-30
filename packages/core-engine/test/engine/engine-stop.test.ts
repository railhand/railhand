import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { makeEngine } from './helpers.ts';

test('a tick that was woken but did not start does not run after stop()', async (t) => {
  const h = await makeEngine(t);
  h.orch.wake();
  await h.orch.stop();
  await h.orch.settled();
  assert.equal(h.orch.tickCount, 0);
});

test('stop() waits for a tick that already runs, and no later tick starts', async (t) => {
  const h = await makeEngine(t);
  h.orch.wake();
  for (let i = 0; i < 1000 && h.orch.tickCount === 0; i++) await delay(1);
  assert.equal(h.orch.tickCount, 1, 'the woken tick started');
  await h.orch.stop();
  h.orch.wake();
  await h.orch.settled();
  assert.equal(h.orch.tickCount, 1);
});
