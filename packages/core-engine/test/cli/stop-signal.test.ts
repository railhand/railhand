import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { withStopSignal } from '../../src/cli/stop-signal.ts';
import { FakeProcess, makeCli } from './helpers.ts';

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
  while (!existsSync(marker)) await new Promise((resolve) => setTimeout(resolve, 20));
  const began = Date.now();
  cli.proc.emit('SIGINT');
  const { code, io } = await result;
  assert.equal(code, 130);
  assert.ok(Date.now() - began < 10_000, 'the program of the check was stopped');
  assert.equal(io.lines.join('\n').includes('badmod: ok'), false, 'a stopped doctor prints no report');
  assert.equal(cli.proc.listenerCount('SIGINT') + cli.proc.listenerCount('SIGTERM'), 0);
});
