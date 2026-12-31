import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectOrchError } from '@railhand/core-testkit';
import { parseStream } from '../src/stream.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// The folders below hold recordings of the real CLI (small runs with the cheapest model): 2.1.331 from 2026-12-12,
// 2.1.346 and 2.1.358 from 2026-12-31. The paths and IDs were replaced (see the README of this package).
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function lines(version: string, name: string): Promise<string[]> {
  return (await readFile(join(FIXTURES, version, name), 'utf8')).split('\n').filter((line) => line !== '');
}

const SUCCESS_RUNS = [
  { version: '2.1.331', sessionId: '00000000-0000-7000-8000-000000000040', costUsd: 0.00378453, usage: { inputTokens: 2, outputTokens: 54, cacheReadTokens: 12333, cacheWriteTokens: 18170 } },
  { version: '2.1.346', sessionId: '00000000-0000-7000-8000-000000000001', costUsd: 0.050744, usage: { inputTokens: 10, outputTokens: 42, cacheReadTokens: 0, cacheWriteTokens: 25262 } },
  { version: '2.1.358', sessionId: '00000000-0000-7000-8000-000000000001', costUsd: 0.019427200000000002, usage: { inputTokens: 10, outputTokens: 50, cacheReadTokens: 16612, cacheWriteTokens: 8753 } },
];

/** The recorded error runs. All three ended with exit code 1. */
const ERROR_RUNS = [
  { version: '2.1.331', maxTurnsCostUsd: 0.00200423, maxBudgetCostUsd: 0.00181928 },
  { version: '2.1.358', maxTurnsCostUsd: 0.019607199999999998, maxBudgetCostUsd: 0.0197822 },
];

for (const run of SUCCESS_RUNS) {
  describe(`claude ${run.version}`, () => {
    test('TC-1302 the recorded success run gives session, cost, turns, tokens and skills', async () => {
      const summary = parseStream(await lines(run.version, 'success.jsonl'));
      assert.equal(summary.sessionId, run.sessionId);
      assert.equal(summary.costUsd, run.costUsd);
      assert.equal(summary.turns, 1);
      assert.equal(summary.isError, false);
      assert.equal(summary.resultSubtype, 'success');
      assert.deepEqual(summary.usage, run.usage);
      assert.ok(summary.skills?.includes('code-review'), 'the init event lists the skills');
    });
  });
}

for (const run of ERROR_RUNS) {
  const recorded = (name: string): string => join(FIXTURES, run.version, name);

  describe(`claude ${run.version}`, () => {
    test('TC-1305 the recorded turn limit run ends with exit code 1 and the text of the CLI is in the message', async (t) => {
      const setup = await setupRun(t, { fake: { fixture: recorded('max-turns.jsonl'), exitCode: 1 } });
      const outcome = await setup.runner.run(setup.input, NEVER);
      assert.equal(outcome.status, 'crashed');
      assert.match(outcome.message ?? '', /exit code 1/);
      assert.match(outcome.message ?? '', /Reached maximum number of turns \(1\)/);
      assert.equal(outcome.costUsd, run.maxTurnsCostUsd);
    });

    test('TC-1305 the recorded budget limit run ends with exit code 1 and the text of the CLI is in the message', async (t) => {
      const setup = await setupRun(t, { fake: { fixture: recorded('max-budget.jsonl'), exitCode: 1 } });
      const outcome = await setup.runner.run(setup.input, NEVER);
      assert.equal(outcome.status, 'crashed');
      assert.match(outcome.message ?? '', /error_max_budget_usd/);
      assert.match(outcome.message ?? '', /Reached maximum budget/);
      assert.equal(outcome.costUsd, run.maxBudgetCostUsd);
    });

    test('TC-1305 the recorded wrong key run is a permanent login error with status 401', async (t) => {
      const setup = await setupRun(t, { fake: { fixture: recorded('auth-error.jsonl'), exitCode: 1 } });
      const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
      assert.equal(error.kind, 'permanent');
      assert.equal(error.details?.status, 401);
      assert.match(error.message, /Invalid API key/);
    });
  });
}
