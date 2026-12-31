import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { OrchError } from '@railhand/core-api';
import type { AgentRunner, BestPracticesProvider } from '@railhand/core-api';
import { FakeCodeHost, tempDir } from '@railhand/core-testkit';
import { withStopSignal } from '../../src/cli/stop-signal.ts';
import { RepoNames } from '../../src/repos/names.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { cloneRootOf } from '../../src/work/layout.ts';
import { FakeProcess, makeCli } from './helpers.ts';
import type { CliHarness } from './helpers.ts';

/** Waits for a condition of a command that runs in the background. It fails after a time, so a test never hangs. */
async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 4000 && !condition(); turn += 1) await delay(5);
  assert.ok(condition(), 'the condition did not become true');
}

/** Agent runs that end only when their signal aborts, like a real agent that works for a long time. */
function endlessUnits(): { runs: UnitInput[]; run(input: UnitInput): Promise<UnitResult> } {
  const runs: UnitInput[] = [];
  return {
    runs,
    run: (input) =>
      new Promise<UnitResult>((resolve) => {
        runs.push(input);
        input.signal?.addEventListener('abort', () => {
          resolve({ ok: false, unitId: input.storyKey, promptId: input.promptId, runDir: '', error: new OrchError('agent', 'stopped', { system: 'agent' }), outcome: 'crashed', costUsd: 0, runs: 1 });
        }, { once: true });
      }),
  };
}

/** Runs the command, sends SIGINT when the first agent run started and returns the exit code. */
async function interruptFirstRun(cli: CliHarness, args: string[], units: { runs: UnitInput[] }): Promise<number> {
  let code: number | undefined;
  void cli.run(args).then((result) => { code = result.code; });
  await until(() => units.runs.length === 1);
  cli.proc.emit('SIGINT');
  await until(() => code !== undefined);
  return code ?? -1;
}

test('TC-801 SIGINT stops the agent run of best-practices update, and --all starts no other technology', async (t) => {
  const cli = await makeCli(t);
  const units = endlessUnits();
  cli.services.units = units;
  let writes = 0;
  const provider: BestPracticesProvider = {
    id: 'none',
    list: () => Promise.resolve(['java', 'kotlin'].map((technology) => ({ technology, file: 'index.md' }))),
    read: () => Promise.resolve('---\ntechnology: java\nversionModel: major\nlines: ["25"]\nupdated: 2026-10-01\n---\n'),
    write: () => { writes += 1; return Promise.resolve(); },
  };
  const agent = { capabilities: { webSearch: true } } as unknown as AgentRunner;
  cli.adapters.push({ port: 'BestPracticesProvider', id: 'none', adapter: provider }, { port: 'AgentRunner', id: 'markdown', adapter: agent });
  assert.equal(await interruptFirstRun(cli, ['best-practices', 'update', '--all'], units), 130);
  assert.equal(units.runs.length, 1);
  assert.equal(writes, 0);
});

test('TC-801 SIGINT stops the agent run of knowledge refresh', async (t) => {
  const cli = await makeCli(t);
  const host = await FakeCodeHost.create({ dir: await tempDir(t) });
  await new RepoNames(cli.workDir, cloneRootOf([], cli.workDir)).assign('fake-github:yourcompany/sample');
  const units = endlessUnits();
  cli.services.units = units;
  // Without a given knowledge step the engine builds the real one.
  delete cli.services.knowledge;
  cli.adapters.push({ port: 'CodeHost', id: 'fake-github', adapter: host });
  assert.equal(await interruptFirstRun(cli, ['knowledge', 'refresh', 'sample'], units), 130);
  assert.equal(units.runs[0]?.signal?.aborted, true);
});

test('TC-801 a stop signal aborts the signal of the work and gives exit code 130, SIGTERM gives 1, and the handlers are removed', async () => {
  const proc = new FakeProcess();
  const code = await withStopSignal(proc, async (signal) => {
    proc.emit('SIGINT');
    assert.equal(signal.aborted, true);
    return await Promise.resolve(0);
  });
  assert.equal(code, 130);
  assert.equal(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
  assert.equal(await withStopSignal(proc, () => { proc.emit('SIGTERM'); return Promise.resolve(0); }), 1);
  assert.equal(await withStopSignal(proc, () => Promise.resolve(2)), 2);
});

test('TC-801 SIGINT during plugin add stops the running tool, ends with 130 and leaves no staging folder', async (t) => {
  const cli = await makeCli(t);
  let started: (() => void) | undefined;
  const running = new Promise<void>((resolve) => { started = resolve; });
  const exec = (_command: string, _args: string[], options?: { signal?: AbortSignal }): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> =>
    new Promise((resolve) => {
      started?.();
      options?.signal?.addEventListener('abort', () => { resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: false }); }, { once: true });
    });
  const result = cli.run(['plugin', 'add', 'some-plugin@1.0.0'], { exec });
  await running;
  cli.proc.emit('SIGINT');
  const { code, io } = await result;
  assert.equal(code, 130);
  assert.match(io.errors.join('\n'), /it was stopped/);
  assert.deepEqual(readdirSync(cli.root).filter((name) => name.startsWith('railhand-add-')), []);
});

test('TC-801 SIGINT while a command runs in the runtime (lead status) gives exit code 130 and removes the handlers', async (t) => {
  const cli = await makeCli(t);
  const io = { out: () => { cli.proc.emit('SIGINT'); }, err: () => undefined };
  const { code } = await cli.run(['lead', 'status'], { io });
  assert.equal(code, 130);
  assert.equal(cli.proc.listenerCount('SIGINT') + cli.proc.listenerCount('SIGTERM'), 0);
});

test('TC-801 SIGINT while doctor runs a tool stops the tool, ends with 130 and removes the handlers', async (t) => {
  const cli = await makeCli(t);
  let aborted = false;
  let started: (() => void) | undefined;
  const running = new Promise<void>((resolve) => { started = resolve; });
  const exec = (_command: string, _args: string[], options?: { signal?: AbortSignal }): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> =>
    new Promise((resolve) => {
      started?.();
      const stop = (): void => { aborted = true; resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: false }); };
      if (options?.signal?.aborted === true) stop();
      else options?.signal?.addEventListener('abort', stop, { once: true });
    });
  const result = cli.run(['doctor'], { exec });
  await running;
  cli.proc.emit('SIGINT');
  assert.equal((await result).code, 130);
  assert.equal(aborted, true);
  assert.equal(cli.proc.listenerCount('SIGINT') + cli.proc.listenerCount('SIGTERM'), 0);
});

const WAITING_MODULE = (marker: string): string => `export default {
  id: 'badmod',
  configSchema: { safeParse: (value) => ({ success: true, data: value }) },
  create: async (config, ctx) => ({ adapters: [], ctx }),
  check: async (instance) => {
    const script = "require('node:fs').writeFileSync(" + JSON.stringify(${JSON.stringify(marker)}) + ", 'x'); setTimeout(() => {}, 60000)";
    const result = await instance.ctx.exec(process.execPath, ['-e', script]);
    return { ok: true, message: 'exit ' + result.exitCode };
  },
};
`;

test('TC-801 SIGINT while the check of a module waits for a program stops that program and doctor ends with 130', async (t) => {
  const marker = join(await tempDir(t), 'started');
  const cli = await makeCli(t, { withBadCheck: true, badCode: WAITING_MODULE(marker) });
  const result = cli.run(['doctor']);
  await until(() => existsSync(marker));
  const began = Date.now();
  cli.proc.emit('SIGINT');
  const { code, io } = await result;
  assert.equal(code, 130);
  assert.ok(Date.now() - began < 10_000, 'the program of the check was stopped');
  assert.equal(io.lines.join('\n').includes('badmod: ok'), false, 'a stopped doctor prints no report');
  assert.equal(cli.proc.listenerCount('SIGINT') + cli.proc.listenerCount('SIGTERM'), 0);
});

test('SIGTERM while serve checks the modules stops the program of the check and releases the lock', async (t) => {
  const marker = join(await tempDir(t), 'started');
  const cli = await makeCli(t, { withBadCheck: true, badCode: WAITING_MODULE(marker) });
  let done: Awaited<ReturnType<CliHarness['run']>> | undefined;
  void cli.run(['serve']).then((result) => { done = result; });
  // When the test fails, `serve` may still run. Stop it, so the test file can end.
  t.after(async () => {
    for (let turn = 0; turn < 900 && done === undefined; turn += 1) {
      cli.proc.emit('SIGTERM');
      await delay(100);
    }
  });
  await until(() => existsSync(marker));
  cli.proc.emit('SIGTERM');
  await until(() => done !== undefined);
  assert.equal(done?.code, 1);
  assert.deepEqual(done.io.errors, [], 'a stopped check is not a start problem');
  assert.equal(existsSync(cli.paths.lockFile), false);
  assert.equal(cli.proc.listenerCount('SIGINT') + cli.proc.listenerCount('SIGTERM'), 0);
});

/** A module whose `create` waits for a program, because `run-once` runs no `check()`. */
const SLOW_CREATE = (marker: string): string => `export default {
  id: 'badmod',
  configSchema: { safeParse: (value) => ({ success: true, data: value }) },
  create: async (config, ctx) => {
    const script = "require('node:fs').writeFileSync(" + JSON.stringify(${JSON.stringify(marker)}) + ", 'x'); setTimeout(() => {}, 60000)";
    await ctx.exec(process.execPath, ['-e', script]);
    return { adapters: [] };
  },
  check: async () => ({ ok: true, message: 'fine' }),
};
`;

test('SIGINT while run-once --fresh-work-dir creates the modules removes the temporary folder', async (t) => {
  const marker = join(await tempDir(t), 'started');
  const cli = await makeCli(t, { withBadCheck: true, badCode: SLOW_CREATE(marker) });
  let exit: number | undefined;
  void cli.run(['run-once', '--fresh-work-dir']).then((result) => { exit = result.code; });
  await until(() => existsSync(marker));
  cli.proc.emit('SIGINT');
  await until(() => exit !== undefined);
  assert.equal(exit, 130);
  assert.deepEqual(readdirSync(cli.root).filter((name) => name.startsWith('railhand-')), []);
});
