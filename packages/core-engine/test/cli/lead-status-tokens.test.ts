import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { formatLeadStatus } from '../../src/commands/lead-status.ts';
import { buildRecord } from '../builders.ts';
import { makeEngine } from '../engine/helpers.ts';
import { cfgOf } from '../lead/helpers.ts';

const end = (storyKey: string, fields: Record<string, unknown>): Record<string, unknown> => ({ time: '2026-10-28T09:00:00.000Z', kind: 'agent-run-end', storyKey, status: 'completed', ...fields });

test('TC-734 the status data has the sum of the tokens of each active story from its run log, and a story without a number is left out', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { key: 'TASK-0001' }));
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0003' }));
  const write = async (key: string, events: Record<string, unknown>[]): Promise<void> => {
    const file = h.paths.runLog(key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${events.map((event) => JSON.stringify(event)).join('\n')}\n`);
  };
  await write('TASK-0001', [end('TASK-0001', { inputTokens: 1000, outputTokens: 100, costUsd: 0 }), end('TASK-0001', { inputTokens: 500, outputTokens: 50, cacheReadTokens: 9 })]);
  await write('TASK-0002', [end('TASK-0002', { costUsd: 0.2 })]);
  const status = await h.orch.leadStatus();
  assert.deepEqual(status.tokens, [{ storyKey: 'TASK-0001', usage: { inputTokens: 1500, outputTokens: 150, cacheReadTokens: 9 } }]);
  assert.match(formatLeadStatus(status, h.clock.now(), cfgOf()).join('\n'), /Agent tokens:\n {2}TASK-0001 {2}1,500 input, 150 output, 9 cache read/);
});
