import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import { parseStream } from '../src/index.ts';
import { FIXTURES } from './helpers/fake-pi.ts';
import { agentEnd, assistant, goodTurn, session, settled, turnEnd, turnStart } from './helpers/events.ts';
import { NEVER, setupRun, TARGET } from './helpers/setup.ts';

/** One failed request that `pi` retries by itself, in the order of the recorded run `error-503-local.jsonl` of `pi` 1.10.0. */
function retried(errorMessage: string): unknown[] {
  return [turnStart(), assistant(0, 'error', errorMessage), turnEnd(), agentEnd(true), { type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage }];
}

const OVERLOADED = '{"type":"overloaded_error","message":"fake"}';

test('TC-1370 an agent_end with willRetry true is not the end of the run, and the retry decides the outcome', async (t) => {
  const first = [session(), ...retried('503: overloaded')];
  assert.equal(parseStream(first.map((event) => JSON.stringify(event))).agentEnd, false);

  const events = [...first, ...goodTurn(), { type: 'auto_retry_end', success: true, attempt: 1 }, agentEnd(), settled()];
  const setup = await setupRun(t);
  await setup.fake.configure({ events });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.turns, 2);
});

test('TC-1371 a stream that ends after willRetry true without a final result is never completed or failed', async (t) => {
  const setup = await setupRun(t);
  const run = async (events: unknown[]) => {
    await setup.fake.configure({ events });
    return setup.runner.run(setup.input, NEVER);
  };
  // A text that the rules of the module do not know: the run did not reach its end, so it is crashed.
  assert.equal((await run([session(), ...retried(OVERLOADED)])).status, 'crashed');
  // The retry gave a good answer, but the stream ends before its own agent_end.
  assert.equal((await run([session(), ...retried(OVERLOADED), ...goodTurn()])).status, 'crashed');

  // The recorded 503 run, cut after its first agent_end: the error text still makes it transient.
  const lines = readFileSync(join(FIXTURES, 'error-503-local.jsonl'), 'utf8').split('\n');
  const cut = lines.slice(0, lines.findIndex((line) => line.includes('"willRetry":true')) + 1);
  await setup.fake.configure({ events: cut });
  const error = await expectOrchError(() => setup.runner.run({ ...setup.input, localModel: TARGET, model: 'local-model-1' }, NEVER));
  assert.equal(error.kind, 'transient');
});

test('TC-1372 the stall timer keeps running while pi waits to retry, so a retry that never comes is stalled', async (t) => {
  const setup = await setupRun(t, { input: { stallMs: 2000, timeoutMs: 20_000 } });
  await setup.fake.configure({ events: [session(), ...retried('503: overloaded')], hang: true });
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'stalled');
});
