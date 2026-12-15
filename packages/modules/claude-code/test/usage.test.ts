import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStream } from '../src/stream.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function lines(version: string, name: string): Promise<string[]> {
  return (await readFile(join(FIXTURES, version, name), 'utf8')).split('\n').filter((line) => line !== '');
}

const resultLine = (usage: unknown): string => JSON.stringify({ type: 'result', is_error: false, num_turns: 1, usage });

test('TC-1335 parseStream reads the tokens of the result event of a recorded run, with the cache numbers', async () => {
  const summary = parseStream(await lines('2.1.331', 'success.jsonl'));
  assert.deepEqual(summary.usage, { inputTokens: 2, outputTokens: 54, cacheReadTokens: 12333, cacheWriteTokens: 18170 });
});

test('TC-1335 the usage of a run with two turns is the total of the result event, not the usage of the last message', async () => {
  const summary = parseStream(await lines('2.1.322', 'edit-run.jsonl'));
  assert.equal(summary.turns, 2);
  assert.deepEqual(summary.usage, { inputTokens: 4, outputTokens: 123, cacheReadTokens: 35229, cacheWriteTokens: 4266 });
});

test('TC-1335 a result without cache numbers gives only input and output, and the last result event wins', async () => {
  assert.deepEqual(parseStream(await lines('2.1.0', 'success.jsonl')).usage, { inputTokens: 5400, outputTokens: 1800 });
  const twice = parseStream([resultLine({ input_tokens: 1, output_tokens: 2 }), resultLine({ input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 5 })]);
  assert.deepEqual(twice.usage, { inputTokens: 3, outputTokens: 4, cacheReadTokens: 5 });
  assert.equal(parseStream([resultLine({ input_tokens: 1, output_tokens: 2 }), '{"type":"result","is_error":false}']).usage, undefined);
});

test('TC-1335 a stream without usage numbers gives no usage and not zero', () => {
  for (const usage of [undefined, null, 'x', [], {}, { input_tokens: 5 }, { output_tokens: 5 }, { input_tokens: '5', output_tokens: 1 }, { input_tokens: -1, output_tokens: 1 }, { input_tokens: 1.5, output_tokens: 1 }]) {
    const summary = parseStream([resultLine(usage)]);
    assert.equal('usage' in summary, false, JSON.stringify(usage));
  }
  assert.equal('usage' in parseStream([]), false);
  assert.deepEqual(parseStream([resultLine({ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 'x', cache_creation_input_tokens: -3 })]).usage, { inputTokens: 1, outputTokens: 2 });
});

test('TC-1335 a completed run has usage in the outcome', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(FIXTURES, '2.1.331', 'success.jsonl') } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(outcome.usage, { inputTokens: 2, outputTokens: 54, cacheReadTokens: 12333, cacheWriteTokens: 18170 });
});

test('TC-1335 a run that ends with the turn limit keeps its usage', async (t) => {
  const limit = await setupRun(t, { fake: { fixture: join(FIXTURES, '2.1.331', 'max-turns.jsonl'), exitCode: 1 } });
  const outcome = await limit.runner.run(limit.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.deepEqual(outcome.usage, { inputTokens: 2, outputTokens: 189, cacheReadTokens: 15353, cacheWriteTokens: 8780 });
});

test('TC-1335 a stream without usage gives an outcome without the key usage', async (t) => {
  const setup = await setupRun(t);
  const file = join(setup.root, 'no-usage.jsonl');
  await writeFile(file, ['{"type":"system","subtype":"init","session_id":"s-1","skills":[]}', '{"type":"result","subtype":"success","is_error":false,"num_turns":1,"session_id":"s-1","total_cost_usd":0.1}'].join('\n') + '\n');
  await setup.fake.configure({ fixture: file });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal('usage' in outcome, false);
});
