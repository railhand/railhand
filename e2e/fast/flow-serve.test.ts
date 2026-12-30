import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { test } from 'node:test';
import { E2eEnv } from '../harness/env.ts';
import { driveServe } from '../harness/flow-serve.ts';
import type { RunningCli, RunOptions } from '../harness/run-cli.ts';

test('driveServe gives serve a longer time limit than its own drive, so the harness does not kill it first', async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'failures' });
  const started: RunOptions[] = [];
  // A process that ends at once stands in for `serve`, because only the options of its start matter here.
  t.mock.method(env, 'start', (_args: string[], options: RunOptions = {}): RunningCli => {
    started.push(options);
    const result = Promise.resolve({ code: 0, signal: null, stdout: '', stderr: '', timedOut: false });
    return { child: { kill: () => true } as unknown as ChildProcess, result };
  });
  const options = { policy: { answers: [] }, until: () => false, intervalMs: 1 };
  await driveServe(env, { ...options, timeoutMs: 360_000 });
  await driveServe(env, options);
  const limits = started.map((entry) => entry.timeoutMs ?? 0);
  assert.equal(limits.length, 2);
  assert.ok((limits[0] ?? 0) > 360_000, `the limit of serve is ${String(limits[0])} ms for a drive of 360000 ms`);
  assert.ok((limits[1] ?? 0) > 240_000, `the limit of serve is ${String(limits[1])} ms for the default drive of 240000 ms`);
});
