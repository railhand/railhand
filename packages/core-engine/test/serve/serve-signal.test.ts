import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { OrchError } from '@railhand/core-api';
import { acquireLock } from '../../src/work/lock.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { runServe } from '../../src/serve/loop.ts';
import type { SignalSource } from '../../src/serve/loop.ts';
import { KEY, readyRecord } from '../builders.ts';
import { makeEngine } from '../engine/helpers.ts';

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let turn = 0; turn < 3000 && !(await condition()); turn += 1) await delay(5);
  assert.ok(await condition(), 'the condition did not become true');
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

test('TC-821 SIGTERM during an agent run stops the run, keeps the saved state, removes the lock and ends serve with code 0', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING'));
  let aborted = false;
  h.options.services = {
    ...h.options.services,
    units: {
      run: (input) =>
        new Promise((resolve) => {
          const stop = (): void => {
            aborted = true;
            resolve({ ok: false, unitId: `${KEY}:${input.promptId}:${String(input.round)}`, promptId: input.promptId, runDir: '', error: new OrchError('agent', 'stopped', { system: 'agent' }), outcome: 'crashed', dropSession: true, costUsd: 0, runs: 1 });
          };
          if (input.signal?.aborted === true) stop();
          else input.signal?.addEventListener('abort', stop);
        }),
    },
  };
  const orch = await h.restart();
  const lock = await acquireLock(h.workDir, process.pid, h.clock);
  assert.ok('heartbeat' in lock);
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const logger = orch.engine.logger;
  const done = runServe({ orch, lock, clock: h.clock, workDir: h.workDir, pollSeconds: 60, signals, logger });
  await until(async () => orch.engine.running.size === 1 && (await exists(h.paths.heartbeatFile)));
  assert.equal(await exists(h.paths.lockFile), true);
  signals.emit('SIGTERM');
  assert.equal(await done, 0);
  assert.equal(aborted, true);
  assert.equal(orch.engine.running.size, 0);
  assert.equal(await exists(h.paths.lockFile), false);
  const saved = await h.state.load(KEY);
  assert.equal(saved?.state, 'ANALYZING');
  assert.equal(saved.decisions.length, 0);
});

test('a request file wakes serve and the `check` request polls the tracker without waiting for the interval', async (t) => {
  const h = await makeEngine(t);
  const lock = await acquireLock(h.workDir, process.pid, h.clock);
  assert.ok('heartbeat' in lock);
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const done = runServe({ orch: h.orch, lock, clock: h.clock, workDir: h.workDir, pollSeconds: 60, signals, logger: h.orch.engine.logger });
  // The watch of a new folder may report the creation of `requests/` and wake one extra tick, so the count can pass 1 before this check.
  await until(() => h.orch.tickCount >= 1);
  await until(() => h.clock.pendingSleeps() === 1);
  const before = h.tracker.calls.of('findStarts').length;
  const tmp = `${h.paths.requestsDir}/probe.tmp`;
  await writeFile(tmp, 'x');
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'check', args: [], user: 'jdoe', time: h.clock.now().toISOString() });
  await until(async () => (await readFile(h.paths.heartbeatFile, 'utf8')).length > 0 && h.tracker.calls.of('findStarts').length > before);
  signals.emit('SIGINT');
  assert.equal(await done, 130);
});

test('TC-821 a watch that cannot start leaves no signal handler behind', async (t) => {
  const h = await makeEngine(t);
  const lock = await acquireLock(h.workDir, process.pid, h.clock);
  assert.ok('heartbeat' in lock);
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const watch = (): Promise<() => void> => Promise.reject(new Error('cannot make requests folder'));
  await assert.rejects(runServe({ orch: h.orch, lock, clock: h.clock, workDir: h.workDir, pollSeconds: 60, signals, logger: h.orch.engine.logger, watch }), /cannot make requests folder/);
  assert.equal(signals.listenerCount('SIGINT'), 0);
  assert.equal(signals.listenerCount('SIGTERM'), 0);
  await lock.release();
});
