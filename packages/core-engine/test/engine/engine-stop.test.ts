import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { OrchError } from '@railhand/core-api';
import { KEY, readyRecord } from '../builders.ts';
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

test('a tick that runs while stop() ends a unit gives the Team Lead no failure of that unit', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING'));
  const entered = Promise.withResolvers<undefined>();
  h.options.services = {
    ...h.options.services,
    units: {
      run: (input) =>
        new Promise((resolve) => {
          entered.resolve(undefined);
          input.signal?.addEventListener('abort', () => {
            resolve({ ok: false, unitId: `${KEY}:${input.promptId}:${String(input.round)}`, promptId: input.promptId, runDir: '', error: new OrchError('agent', 'stopped', { system: 'agent' }), outcome: 'crashed', costUsd: 0, runs: 1 });
          });
        }),
    },
  };
  const orch = await h.restart();
  await orch.tick();
  await entered.promise;
  // A tick that is slow to read its story, for example a tick that the watch of `requests/` woke.
  const readGate = Promise.withResolvers<undefined>();
  const read = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (key) => {
    await readGate.promise;
    return read(key);
  };
  const slow = orch.tick({ poll: false });
  // The unit saved its failed outcome and reported it, and it is not discarded yet.
  const save = h.state.save.bind(h.state);
  const saveGate = Promise.withResolvers<undefined>();
  const booking = Promise.withResolvers<undefined>();
  let first = true;
  h.state.save = async (record) => {
    if (first) {
      first = false;
      booking.resolve(undefined);
      await saveGate.promise;
    }
    return save(record);
  };
  const stopping = orch.stop();
  await booking.promise;
  readGate.resolve(undefined);
  await delay(200);
  saveGate.resolve(undefined);
  await slow;
  await stopping;
  assert.equal((await h.state.load(KEY))?.decisions.length, 0);
});
