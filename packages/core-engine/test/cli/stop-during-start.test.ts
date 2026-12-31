import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startFakeHttp } from '@railhand/core-testkit';
import { withStopSignal } from '../../src/cli/stop-signal.ts';
import { FakeProcess, makeCli } from './helpers.ts';
import type { CliHarness } from './helpers.ts';

/** Runs the command and sends the signal when the probe waits for the server. */
async function stopDuringProbe(t: TestContext, args: string[], signal: 'SIGINT' | 'SIGTERM'): Promise<{ cli: CliHarness; code: number; errors: string[] }> {
  // The answer comes so late that the probe still waits when the signal comes.
  const server = await startFakeHttp([{ method: 'GET', path: '/health', delayMs: 600_000 }], t);
  const cli = await makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${server.url} }` });
  const running = cli.run(args);
  for (let turn = 0; turn < 2000 && server.requests.length === 0; turn += 1) await delay(5);
  assert.equal(server.requests.length, 1, 'the probe sent no request');
  cli.proc.emit(signal);
  const { code, io } = await running;
  assert.equal(cli.proc.listenerCount('SIGINT') + cli.proc.listenerCount('SIGTERM'), 0);
  return { cli, code, errors: io.errors };
}

test('TC-877 work that fails because of a stop signal gives the exit code of the signal, and another failure stays an error', async () => {
  const proc = new FakeProcess();
  const stopped = (name: 'SIGINT' | 'SIGTERM'): Promise<number> => withStopSignal(proc, () => { proc.emit(name); return Promise.reject(new Error('aborted')); });
  assert.equal(await stopped('SIGINT'), 130);
  assert.equal(await stopped('SIGTERM'), 1);
  await assert.rejects(withStopSignal(proc, () => Promise.reject(new Error('boom'))), /boom/);
  assert.equal(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM'), 0);
});

test('TC-877 SIGINT and SIGTERM during the local model probe of doctor give 130 and 1, and no error line', async (t) => {
  for (const [signal, expected] of [['SIGINT', 130], ['SIGTERM', 1]] as const) {
    const { code, errors } = await stopDuringProbe(t, ['doctor'], signal);
    assert.equal(code, expected, signal);
    assert.deepEqual(errors, [], signal);
  }
});

test('TC-878 SIGINT and SIGTERM during the start of a command that takes the lock give 130 and 1, and release the lock', async (t) => {
  for (const [signal, expected] of [['SIGINT', 130], ['SIGTERM', 1]] as const) {
    const { cli, code, errors } = await stopDuringProbe(t, ['check'], signal);
    assert.equal(code, expected, signal);
    assert.deepEqual(errors, [], signal);
    assert.equal(existsSync(cli.paths.lockFile), false, signal);
    assert.equal(cli.tracker.calls.of('findStarts').length, 0, signal);
  }
});
