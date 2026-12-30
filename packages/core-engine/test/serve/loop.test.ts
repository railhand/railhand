import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fixedClock } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { runServe } from '../../src/serve/loop.ts';
import type { ServeDeps, ServeOrchestrator, SignalSource } from '../../src/serve/loop.ts';

const NOW = '2026-10-28T10:00:00.000Z';

interface Harness {
  clock: FixedClock;
  signals: SignalSource & EventEmitter;
  ticks: (boolean | undefined)[];
  events: string[];
  deps: ServeDeps;
  onChange(): void;
}

function harness(overrides: Partial<ServeDeps> = {}, orch: Partial<ServeOrchestrator> = {}): Harness {
  const clock = fixedClock(NOW);
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const ticks: (boolean | undefined)[] = [];
  const events: string[] = [];
  let change: () => void = () => undefined;
  const record = (event: string): Promise<void> => {
    events.push(event);
    return Promise.resolve();
  };
  const deps: ServeDeps = {
    orch: {
      tick: (options) => {
        ticks.push(options?.poll);
        return record('tick');
      },
      wake: () => void record('wake'),
      stop: () => record('stop'),
      ...orch,
    },
    lock: { heartbeat: () => record('heartbeat'), release: () => record('release') },
    clock,
    workDir: '/work',
    pollSeconds: 60,
    signals,
    logger: { info: () => undefined, warn: () => undefined, error: (msg) => events.push(`error:${msg}`) },
    watch: (_dir, onChange) => {
      change = onChange;
      return Promise.resolve(() => void record('unwatch'));
    },
    ...overrides,
  };
  return { clock, signals, ticks, events, deps, onChange: () => { change(); } };
}

async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !condition(); turn += 1) await nextTurn();
  assert.ok(condition(), 'the condition did not become true');
}

async function minutes(h: Harness, count: number): Promise<void> {
  for (let minute = 0; minute < count; minute += 1) {
    await until(() => h.clock.pendingSleeps() === 1);
    h.clock.advance(60_000);
    await nextTurn();
  }
}

test('TC-819 serve ticks with a poll at each interval of the tracker and writes a heartbeat after each tick', async () => {
  const h = harness();
  const done = runServe(h.deps);
  await until(() => h.ticks.length === 1 && h.clock.pendingSleeps() === 1);
  assert.deepEqual(h.events.slice(0, 2), ['tick', 'heartbeat']);
  h.clock.advance(60_000);
  await until(() => h.ticks.length === 2);
  assert.deepEqual(h.ticks, [true, true]);
  await until(() => h.events.filter((event) => event === 'heartbeat').length === 2);
  h.signals.emit('SIGTERM');
  assert.equal(await done, 0);
});

test('a change in requests wakes the orchestrator without a poll, and the watch stops at the end', async () => {
  const h = harness();
  const done = runServe(h.deps);
  await until(() => h.clock.pendingSleeps() === 1);
  h.onChange();
  assert.equal(h.events.filter((event) => event === 'wake').length, 1);
  h.signals.emit('SIGTERM');
  await done;
  assert.ok(h.events.includes('unwatch'));
});

test('retention runs after the first tick and then once a day', async () => {
  let runs = 0;
  const h = harness({ retention: () => Promise.resolve(void (runs += 1)) });
  const done = runServe(h.deps);
  await until(() => runs === 1);
  await minutes(h, 60);
  assert.equal(runs, 1);
  await minutes(h, 24 * 60);
  await until(() => runs === 2);
  h.signals.emit('SIGTERM');
  await done;
});

test('SIGINT gives exit code 130, SIGTERM gives 0, both stop the units first and release the lock last', async () => {
  const sigint = harness();
  const first = runServe(sigint.deps);
  await until(() => sigint.clock.pendingSleeps() === 1);
  sigint.signals.emit('SIGINT');
  assert.equal(await first, 130);
  assert.deepEqual(sigint.events.filter((event) => ['stop', 'unwatch', 'release'].includes(event)), ['stop', 'unwatch', 'release']);
  assert.equal(sigint.signals.listenerCount('SIGINT'), 0);
  assert.equal(sigint.signals.listenerCount('SIGTERM'), 0);
  const sigterm = harness();
  const second = runServe(sigterm.deps);
  await until(() => sigterm.clock.pendingSleeps() === 1);
  sigterm.signals.emit('SIGTERM');
  assert.equal(await second, 0);
});

test('TC-821 a stop that does not end is cut after 20 seconds and the lock is still released', async () => {
  const h = harness({}, { stop: () => new Promise<void>(() => undefined) });
  const done = runServe(h.deps);
  await until(() => h.clock.pendingSleeps() === 1);
  h.signals.emit('SIGTERM');
  await until(() => h.clock.pendingSleeps() === 1);
  h.clock.advance(20_000);
  assert.equal(await done, 0);
  assert.ok(h.events.includes('release'));
});

test('TC-821 SIGTERM during a tick that does not end releases the lock after 20 seconds', async () => {
  let cut = false;
  const h = harness({ onStopCut: () => { cut = true; } }, { tick: () => new Promise<unknown>(() => undefined) });
  const done = runServe(h.deps);
  await until(() => h.signals.listenerCount('SIGTERM') === 1);
  h.signals.emit('SIGTERM');
  await until(() => h.clock.pendingSleeps() === 1);
  h.clock.advance(20_000);
  assert.equal(await done, 0);
  assert.equal(cut, true, 'the caller learns that work still runs');
  assert.ok(h.events.includes('release'));
  assert.equal(h.events.includes('heartbeat'), false, 'no write after the release');
});

test('TC-821 a tick that ends after the limit writes nothing after the release of the lock', async () => {
  let endTick: () => void = () => undefined;
  const tick = (): Promise<void> => new Promise<void>((resolve) => { endTick = resolve; });
  const h = harness({}, { tick });
  const done = runServe(h.deps);
  await until(() => h.signals.listenerCount('SIGTERM') === 1);
  h.signals.emit('SIGTERM');
  await until(() => h.clock.pendingSleeps() === 1);
  h.clock.advance(20_000);
  await done;
  endTick();
  for (let turn = 0; turn < 20; turn += 1) await nextTurn();
  assert.equal(h.events.includes('heartbeat'), false);
});

test('a tick that fails is logged, the heartbeat is still written and the loop goes on', async () => {
  let calls = 0;
  const tick = (): Promise<unknown> => {
    calls += 1;
    return calls === 1 ? Promise.reject(new Error('tracker is down')) : Promise.resolve({});
  };
  const h = harness({}, { tick });
  const done = runServe(h.deps);
  await until(() => h.clock.pendingSleeps() === 1);
  assert.ok(h.events.includes('error:A tick failed'));
  assert.ok(h.events.includes('heartbeat'));
  h.clock.advance(60_000);
  await until(() => calls === 2);
  h.signals.emit('SIGTERM');
  await done;
});

test('the web hook starts before the loop and stops on shutdown', async () => {
  const h = harness();
  h.deps.web = {
    start: () => (h.events.push('web-start'), Promise.resolve()),
    stop: () => (h.events.push('web-stop'), Promise.resolve()),
  };
  const done = runServe(h.deps);
  await until(() => h.clock.pendingSleeps() === 1);
  h.signals.emit('SIGTERM');
  await done;
  assert.deepEqual(h.events.filter((event) => event.startsWith('web') || event === 'tick'), ['web-start', 'tick', 'web-stop']);
});

test('TC-855 serve runs the cleanup after each tick, and a failing cleanup does not end the loop', async () => {
  const h = harness();
  h.deps.cleanup = () => {
    h.events.push('cleanup');
    return Promise.reject(new Error('disk'));
  };
  const done = runServe(h.deps);
  await until(() => h.clock.pendingSleeps() === 1);
  await minutes(h, 1);
  await until(() => h.ticks.length === 2 && h.clock.pendingSleeps() === 1);
  assert.deepEqual(h.events.filter((event) => event === 'tick' || event === 'cleanup'), ['tick', 'cleanup', 'tick', 'cleanup']);
  assert.ok(h.events.includes('error:The cleanup failed'));
  h.signals.emit('SIGTERM');
  assert.equal(await done, 0);
});
