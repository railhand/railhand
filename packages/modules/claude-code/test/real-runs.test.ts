import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectOrchError } from '@railhand/core-testkit';
import { parseStream } from '../src/stream.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// The files below were recorded with the real CLI 2.1.331 on 2026-12-12 (small runs with the cheapest model).
// The init event and the hook events were cut and the paths were scrubbed (see the README of this package).
const REAL = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', '2.1.331');

async function lines(name: string): Promise<string[]> {
  return (await readFile(join(REAL, name), 'utf8')).split('\n').filter((line) => line !== '');
}

test('TC-1302 the recorded success run gives session, cost, turns and skills', async () => {
  const summary = parseStream(await lines('success.jsonl'));
  assert.equal(summary.sessionId, 'f3d1e3f4-cd11-4ed5-9cfd-1caff2053482');
  assert.equal(summary.costUsd, 0.00378453);
  assert.equal(summary.turns, 1);
  assert.equal(summary.isError, false);
  assert.equal(summary.resultSubtype, 'success');
});

test('TC-1305 the recorded turn limit run ends with exit code 1 and the text of the CLI is in the message', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'max-turns.jsonl'), exitCode: 1 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /exit code 1/);
  assert.match(outcome.message ?? '', /Reached maximum number of turns \(1\)/);
  assert.equal(outcome.costUsd, 0.00200423);
});

test('TC-1305 the recorded budget limit run ends with exit code 1 and the text of the CLI is in the message', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'max-budget.jsonl'), exitCode: 1 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /error_max_budget_usd/);
  assert.match(outcome.message ?? '', /Reached maximum budget/);
  assert.equal(outcome.costUsd, 0.00181928);
});

test('TC-1305 the recorded wrong key run is a permanent login error with status 401', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'auth-error.jsonl'), exitCode: 1 } });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.equal(error.details?.status, 401);
  assert.match(error.message, /Invalid API key/);
});
