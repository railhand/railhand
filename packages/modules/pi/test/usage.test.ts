import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStream } from '../src/index.ts';
import { agentEnd, assistant, session, settled, turnEnd, turnStart } from './helpers/events.ts';
import { NEVER, setupRun, TARGET } from './helpers/setup.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function fixture(name: string): string[] {
  return readFileSync(join(HERE, 'fixtures', '1.10.0', name), 'utf8').split('\n').filter((line) => line !== '');
}

/** The end of an assistant message with the usage numbers of `pi` (one request). `usage` can be any object. */
const withUsage = (usage: unknown, type = 'message_end', role = 'assistant'): string => JSON.stringify({ type, message: { role, stopReason: 'stop', usage } });

test('TC-1336 the cloud fixture gives the sum of the usage of its 3 assistant messages, not the last one', () => {
  const summary = parseStream(fixture('success-cloud.jsonl'));
  // The 3 requests had input 4, 2 and 2, output 95, 76 and 34, cache read 1339, 2587 and 2711, cache write 1248, 124 and 93.
  assert.deepEqual(summary.usage, { inputTokens: 8, outputTokens: 205, cacheReadTokens: 6637, cacheWriteTokens: 1465 });
});

test('TC-1336 the local fixture gives its usage with zero cache numbers, and the failed request gives zeros', () => {
  assert.deepEqual(parseStream(fixture('success-local.jsonl')).usage, { inputTokens: 1560, outputTokens: 14, cacheReadTokens: 0, cacheWriteTokens: 0 });
  assert.deepEqual(parseStream(fixture('error-local.jsonl')).usage, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
});

test('TC-1336 only the end of an assistant message counts, not the updates, the turn end, a user message or a tool result', () => {
  const summary = parseStream([
    withUsage({ input: 100, output: 7 }, 'message_update'),
    withUsage({ input: 100, output: 7 }, 'message_end', 'user'),
    withUsage({ input: 100, output: 7 }, 'message_end', 'toolResult'),
    withUsage({ input: 10, output: 2, cacheRead: 3 }),
    withUsage({ input: 10, output: 2, cacheRead: 3 }, 'turn_end'),
    withUsage({ input: 20, output: 4, cacheWrite: 5 }),
  ]);
  assert.deepEqual(summary.usage, { inputTokens: 30, outputTokens: 6, cacheReadTokens: 3, cacheWriteTokens: 5 });
});

test('TC-1336 a message without usable numbers is skipped, and a stream without any gives no usage and not zero', () => {
  const none = parseStream([JSON.stringify(assistant(0.5)), withUsage(undefined), withUsage(null), withUsage({}), withUsage({ input: 5 }), withUsage({ output: 5 }), withUsage({ input: '5', output: 1 }), withUsage({ input: -1, output: 1 }), withUsage({ input: 1.5, output: 1 })]);
  assert.equal('usage' in none, false);
  assert.equal('usage' in parseStream([]), false);
  const mixed = parseStream([withUsage({ input: 5 }), withUsage({ input: 10, output: 2, cacheRead: 'x', cacheWrite: -1 }), JSON.stringify(assistant(0.1))]);
  assert.deepEqual(mixed.usage, { inputTokens: 10, outputTokens: 2 });
});

test('TC-1336 a cloud run has usage in the outcome', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'success-cloud.jsonl' } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(outcome.usage, { inputTokens: 8, outputTokens: 205, cacheReadTokens: 6637, cacheWriteTokens: 1465 });
});

test('TC-1336 a local run has its usage and the cost 0', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'success-local.jsonl' } });
  const outcome = await setup.runner.run({ ...setup.input, localModel: TARGET, model: 'local-model-1' }, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.costUsd, 0);
  assert.deepEqual(outcome.usage, { inputTokens: 1560, outputTokens: 14, cacheReadTokens: 0, cacheWriteTokens: 0 });
});

test('TC-1336 a stop by the turn limit and a run without usage numbers', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ events: [session(), turnStart(), withUsage({ input: 7, output: 1 }), turnEnd(), turnStart(), withUsage({ input: 9, output: 2 }), turnEnd(), turnStart()], hang: true });
  const stopped = await setup.runner.run({ ...setup.input, maxTurns: 2 }, NEVER);
  assert.equal(stopped.status, 'crashed');
  assert.deepEqual(stopped.usage, { inputTokens: 16, outputTokens: 3 });
  await setup.fake.configure({ events: [session(), turnStart(), assistant(0.01), turnEnd(), agentEnd(), settled()] });
  const plain = await setup.runner.run(setup.input, NEVER);
  assert.equal(plain.status, 'completed');
  assert.equal('usage' in plain, false);
});
