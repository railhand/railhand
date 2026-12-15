import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeRunner, VALID_AGENT_RESULT, writes } from './helpers.ts';

const USAGE = { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 900, cacheWriteTokens: 30 };
const TOKEN_KEYS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'];

const endEvents = async (kit: Awaited<ReturnType<typeof makeRunner>>): Promise<Record<string, unknown>[]> => (await kit.events()).filter((event) => event.kind === 'agent-run-end');

test('TC-637 the agent-run-end event has the token fields of the outcome, next to the cost', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT, { costUsd: 0.25, usage: USAGE })] });
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  const [end] = await endEvents(kit);
  assert.ok(end);
  for (const key of TOKEN_KEYS) assert.equal(end[key], USAGE[key as keyof typeof USAGE], key);
  assert.equal(end.costUsd, 0.25);
});

test('TC-637 an outcome with input and output only writes only those two fields, and an outcome without usage writes none', async (t) => {
  const small = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT, { usage: { inputTokens: 5, outputTokens: 1 } })] });
  await small.runner.run(small.input());
  const [smallEnd] = await endEvents(small);
  assert.deepEqual([smallEnd?.inputTokens, smallEnd?.outputTokens, 'cacheReadTokens' in (smallEnd ?? {}), 'cacheWriteTokens' in (smallEnd ?? {})], [5, 1, false, false]);
  const none = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT)] });
  await none.runner.run(none.input());
  const [noneEnd] = await endEvents(none);
  assert.ok(noneEnd);
  for (const key of TOKEN_KEYS) assert.equal(key in noneEnd, false, key);
});

test('TC-637 a failed run and a repair run each write their own tokens', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"nope":1}', { usage: { inputTokens: 100, outputTokens: 10 } }), writes(VALID_AGENT_RESULT, { usage: { inputTokens: 40, outputTokens: 4 } })] });
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  assert.equal(result.repaired, true);
  const ends = await endEvents(kit);
  assert.deepEqual(ends.map((end) => [end.inputTokens, end.outputTokens]), [[100, 10], [40, 4]]);
});

test('TC-637 a module cannot put another key or a bad value into the event through usage', async (t) => {
  const bad = { inputTokens: 7, outputTokens: 1, cacheReadTokens: -4, secret: 'x' } as never;
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT, { usage: bad })] });
  await kit.runner.run(kit.input());
  const [end] = await endEvents(kit);
  assert.ok(end);
  assert.equal(end.inputTokens, 7);
  assert.equal('cacheReadTokens' in end, false);
  assert.equal('secret' in end, false);
});
