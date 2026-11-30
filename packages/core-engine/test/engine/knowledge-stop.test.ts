import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { buildRecord, makeEngine } from './helpers.ts';

/** A knowledge step that does not end until its signal aborts. `release` ends it by hand, so a failed test does not hang. */
async function startWaitingStep(t: Parameters<typeof makeEngine>[0]) {
  const release = Promise.withResolvers<undefined>();
  // This hook is registered before the one of `makeEngine`, so it runs first and a hanging step cannot block the stop of the engine.
  t.after(() => {
    release.resolve(undefined);
  });
  const h = await makeEngine(t);
  const entered = Promise.withResolvers<AbortSignal | undefined>();
  h.knowledge.prepare = async (_repository, _story, options) => {
    entered.resolve(options?.signal);
    await Promise.race([release.promise, new Promise<void>((resolve) => options?.signal?.addEventListener('abort', () => { resolve(); }, { once: true }))]);
    return { status: 'blocked', reason: 'The step was stopped' };
  };
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.orch.tick();
  const signal = await Promise.race([entered.promise, delay(2000).then(() => 'late' as const)]);
  assert.notEqual(signal, 'late', 'the knowledge step started');
  return { h, signal: signal as AbortSignal | undefined, release };
}

test('TC-821 stop() ends a knowledge step in flight and leaves the story in ANALYZING', async (t) => {
  const { h, signal } = await startWaitingStep(t);
  assert.ok(signal, 'the knowledge step has a signal');
  const stopped = h.orch.stop();
  assert.notEqual(await Promise.race([stopped.then(() => 'done'), delay(2000).then(() => 'hung')]), 'hung', 'stop() does not wait for the step');
  assert.equal(signal.aborted, true);
  assert.equal((await h.state.load('TASK-0001'))?.state, 'ANALYZING');
});

test('TC-716 the kill switch stops a knowledge step in flight', async (t) => {
  const { h, signal } = await startWaitingStep(t);
  assert.ok(signal, 'the knowledge step has a signal');
  await h.orch.saveKillSwitch(true, 'u-17');
  assert.equal(signal.aborted, true);
  await h.orch.stop();
});
