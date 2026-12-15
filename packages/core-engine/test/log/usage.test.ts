import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatUsage, usageFields, usageOfEvents } from '../../src/log/usage.ts';

const end = (fields: Record<string, unknown>): Record<string, unknown> => ({ kind: 'agent-run-end', storyKey: 'TASK-0001', status: 'completed', ...fields });

test('TC-638 usageOfEvents adds the token fields of all agent-run-end events and ignores every other event', () => {
  const events = [
    end({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 5 }),
    { kind: 'agent-run', inputTokens: 1000, outputTokens: 1000 },
    { kind: 'unit-end', inputTokens: 1000, outputTokens: 1000 },
    end({ inputTokens: 20, outputTokens: 3, cacheWriteTokens: 7 }),
    end({ status: 'failed' }),
  ];
  assert.deepEqual(usageOfEvents(events), { inputTokens: 30, outputTokens: 5, cacheReadTokens: 5, cacheWriteTokens: 7 });
});

test('TC-638 the cache sums are set only when an event has the field', () => {
  assert.deepEqual(usageOfEvents([end({ inputTokens: 1, outputTokens: 2 }), end({ inputTokens: 3, outputTokens: 4 })]), { inputTokens: 4, outputTokens: 6 });
});

test('TC-638 no event with tokens, a sum of 0 and events with values that are not counts give no usage', () => {
  assert.equal(usageOfEvents([]), undefined);
  assert.equal(usageOfEvents([end({}), end({ status: 'crashed' })]), undefined);
  assert.equal(usageOfEvents([end({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })]), undefined);
  assert.equal(usageOfEvents([end({ inputTokens: '5', outputTokens: 1 }), end({ inputTokens: 5 }), end({ inputTokens: -1, outputTokens: 1 }), end({ inputTokens: 1.5, outputTokens: 1 })]), undefined);
  assert.deepEqual(usageOfEvents([end({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 'x', cacheWriteTokens: -2 })]), { inputTokens: 1, outputTokens: 1 });
});

test('TC-637 usageFields gives the four keys of the usage, and nothing for a missing usage or a value that is not a count', () => {
  assert.deepEqual(usageFields({ inputTokens: 3, outputTokens: 4, cacheReadTokens: 5, cacheWriteTokens: 6 }), { inputTokens: 3, outputTokens: 4, cacheReadTokens: 5, cacheWriteTokens: 6 });
  assert.deepEqual(usageFields({ inputTokens: 3, outputTokens: 4 }), { inputTokens: 3, outputTokens: 4 });
  assert.deepEqual(usageFields(undefined), {});
  assert.deepEqual(usageFields({ inputTokens: Number.NaN, outputTokens: 4 }), {});
  assert.deepEqual(usageFields({ inputTokens: 1, outputTokens: 4, cacheReadTokens: -1, extra: 9 } as never), { inputTokens: 1, outputTokens: 4 });
});

test('TC-638 formatUsage is plain text with grouped numbers and shows a cache number only when it is not 0', () => {
  assert.equal(formatUsage({ inputTokens: 12345, outputTokens: 678 }), '12,345 input, 678 output');
  assert.equal(formatUsage({ inputTokens: 4, outputTokens: 123, cacheReadTokens: 35229, cacheWriteTokens: 4266 }), '4 input, 123 output, 35,229 cache read, 4,266 cache write');
  assert.equal(formatUsage({ inputTokens: 1560, outputTokens: 14, cacheReadTokens: 0, cacheWriteTokens: 0 }), '1,560 input, 14 output');
  assert.doesNotMatch(formatUsage({ inputTokens: 1, outputTokens: 1 }), /[$€]|USD/);
});
