import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { KnowledgeService } from '../../src/knowledge/service.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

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
  const signal = await Promise.race([entered.promise, delay(2000, 'late' as const, { ref: false })]);
  assert.notEqual(signal, 'late', 'the knowledge step started');
  return { h, signal: signal as AbortSignal | undefined, release };
}

test('TC-821 stop() ends a knowledge step in flight and leaves the story in ANALYZING', async (t) => {
  const { h, signal } = await startWaitingStep(t);
  assert.ok(signal, 'the knowledge step has a signal');
  const stopped = h.orch.stop();
  assert.notEqual(await Promise.race([stopped.then(() => 'done'), delay(2000, 'hung', { ref: false })]), 'hung', 'stop() does not wait for the step');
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

/** An engine whose knowledge service is a fake refresh of the repository `sample` that ends when its signal aborts. */
async function withRefresh(t: TestContext) {
  const release = Promise.withResolvers<undefined>();
  t.after(() => {
    release.resolve(undefined);
  });
  const h = await makeEngine(t);
  await h.orch.engine.names.assign('github:yourcompany/sample');
  const entered = Promise.withResolvers<AbortSignal | undefined>();
  let calls = 0;
  const prepare = async (_repository: unknown, _story: unknown, flags: { signal?: AbortSignal }) => {
    calls += 1;
    entered.resolve(flags.signal);
    await Promise.race([release.promise, new Promise<void>((resolve) => flags.signal?.addEventListener('abort', () => { resolve(); }, { once: true }))]);
    return { status: 'ready' as const, versions: {}, warnings: [] };
  };
  h.orch.engine.knowledgeService = { prepare } as unknown as KnowledgeService;
  const request = (command: string): Promise<string> => writeRequest(h.workDir, { schemaVersion: 1, command, args: ['sample'], user: 'jdoe', time: h.clock.now().toISOString() });
  return { h, entered, request, calls: (): number => calls };
}

const failedReason = async (h: EngineHarness): Promise<string> => {
  const [name = ''] = await readdir(h.paths.requestsFailedDir);
  return (JSON.parse(await readFile(join(h.paths.requestsFailedDir, name), 'utf8')) as { reason: string }).reason;
};

test('the kill switch stops a queued knowledge refresh', async (t) => {
  const { h, entered, request } = await withRefresh(t);
  await request('knowledge refresh');
  const tick = h.orch.tick();
  const signal = await entered.promise;
  assert.ok(signal, 'the refresh has a signal');
  h.orch.setKillSwitch(true);
  await tick;
  assert.equal(signal.aborted, true);
  assert.match(await failedReason(h), /stopped/);
});

test('a queued knowledge refresh does not start while the kill switch is on', async (t) => {
  const { h, request, calls } = await withRefresh(t);
  h.orch.setKillSwitch(true);
  await request('knowledge refresh');
  await h.orch.tick();
  assert.equal(calls(), 0);
  assert.match(await failedReason(h), /kill switch/);
});

test('stop() ends a queued knowledge refresh', async (t) => {
  const { h, entered, request } = await withRefresh(t);
  await request('knowledge refresh');
  const tick = h.orch.tick();
  const signal = await entered.promise;
  await h.orch.stop();
  await tick;
  assert.equal(signal?.aborted, true);
});

test('a queued knowledge clear waits for a later tick while a step of the repository runs, and the tick goes on', async (t) => {
  const { h, request } = await withRefresh(t);
  const step = Promise.withResolvers<undefined>();
  const running = h.orch.engine.mutex.run('sample', () => step.promise);
  await request('knowledge clear');
  await h.orch.tick();
  assert.equal((await readdir(h.paths.requestsDir)).filter((name) => name.endsWith('.json')).length, 1, 'the request is kept');
  step.resolve(undefined);
  await running;
  await h.orch.tick();
  assert.equal((await readdir(h.paths.requestsDir)).filter((name) => name.endsWith('.json')).length, 0);
});
