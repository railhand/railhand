import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectOrchError } from '@railhand/core-testkit';
import { parseStream } from '../src/stream.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// The files below were recorded with the real CLI 1.0.122 on 2026-12-12 (small runs).
// The long start events (skills, MCP servers, usage details) were cut and the paths were scrubbed.
const REAL = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', '1.0.122');

async function lines(name: string): Promise<string[]> {
  return (await readFile(join(REAL, name), 'utf8')).split('\n').filter((line) => line !== '');
}

test('TC-1304 the recorded success run has a result event with exit code 0 and one premium request', async () => {
  const summary = parseStream(await lines('success.jsonl'));
  assert.equal(summary.hasResult, true);
  assert.equal(summary.resultExitCode, 0);
  assert.equal(summary.sessionId, '00000000-0000-7000-8000-000000000559');
  assert.equal(summary.premiumRequests, 1);
  assert.deepEqual(summary.deniedTools, []);
});

test('TC-1305 the recorded run with a denied shell tool is completed and names the denied tool', async (t) => {
  const summary = parseStream(await lines('permission-denied.jsonl'));
  assert.deepEqual(summary.deniedTools, ['shell']);
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'permission-denied.jsonl'), exitCode: 0 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.match(outcome.message ?? '', /denied by the CLI: shell/);
});

test('TC-1305 the recorded run with a model that is not available is a permanent error', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'model-unavailable.jsonl'), exitCode: 1 } });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /gpt-5-mini/);
});
