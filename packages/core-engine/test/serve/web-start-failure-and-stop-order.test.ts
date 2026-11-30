import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import type { ControlApi } from '@railhand/core-api';
import { FakeAuthProvider, FakeWebUi } from '@railhand/core-testkit';
import { runServe } from '../../src/serve/loop.ts';
import type { ServeDeps, SignalSource } from '../../src/serve/loop.ts';
import { createWebHook } from '../../src/serve/web.ts';
import { makeEngine } from '../engine/helpers.ts';

class FailingStartUi extends FakeWebUi {
  override start(): ReturnType<FakeWebUi['start']> {
    return Promise.reject(new Error('The port is in use'));
  }
}

class RecordingUi extends FakeWebUi {
  readonly #events: string[];

  constructor(events: string[]) {
    super();
    this.#events = events;
  }

  override async stop(): Promise<void> {
    this.#events.push('web-stop');
    await super.stop();
  }
}

async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1000 && !condition(); turn += 1) await pause(5);
  assert.ok(condition(), 'the condition did not become true');
}

async function serveWith(t: Parameters<typeof makeEngine>[0], ui: FakeWebUi, events: string[]): Promise<{ done: Promise<number>; signals: EventEmitter; errors: string[]; ticks: () => number }> {
  const h = await makeEngine(t);
  const errors: string[] = [];
  const web = createWebHook({ ui, auth: new FakeAuthProvider(), control: {} as ControlApi, logger: { info: () => undefined, warn: () => undefined } });
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const deps: ServeDeps = {
    orch: h.orch,
    lock: { heartbeat: () => Promise.resolve(), release: () => { events.push('release'); return Promise.resolve(); } },
    clock: h.clock,
    workDir: h.workDir,
    pollSeconds: 60,
    signals,
    logger: { info: () => undefined, warn: () => undefined, error: (message) => errors.push(message) },
    watch: () => Promise.resolve(() => undefined),
    web,
  };
  const done = runServe(deps);
  await until(() => h.clock.pendingSleeps() === 1);
  return { done, signals, errors, ticks: () => h.orch.tickCount };
}

test('serve stops the web page before it releases the lock', async (t) => {
  const events: string[] = [];
  const run = await serveWith(t, new RecordingUi(events), events);
  run.signals.emit('SIGTERM');
  assert.equal(await run.done, 0);
  assert.deepEqual(events, ['web-stop', 'release']);
});

test('serve goes on without the page when WebUi.start fails, and never calls stop', async (t) => {
  const events: string[] = [];
  const ui = new FailingStartUi();
  const run = await serveWith(t, ui, events);
  assert.deepEqual(run.errors, ['The web page did not start']);
  assert.ok(run.ticks() >= 1, 'the first tick ran');
  run.signals.emit('SIGTERM');
  assert.equal(await run.done, 0);
  assert.equal(ui.calls.of('stop').length, 0);
  assert.deepEqual(events, ['release']);
});
