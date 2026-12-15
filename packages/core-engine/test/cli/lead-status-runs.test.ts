import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { formatLeadStatus } from '../../src/commands/lead-status.ts';
import { buildRecord } from '../builders.ts';
import { makeEngine } from '../engine/helpers.ts';
import { cfgOf } from '../lead/helpers.ts';

const end = (storyKey: string, fields: Record<string, unknown>): Record<string, unknown> => ({
  time: '2026-10-28T09:00:00.000Z',
  kind: 'agent-run-end',
  storyKey,
  unit: `${storyKey}:write-spec:1`,
  status: 'completed',
  resultValid: true,
  ...fields,
});

test('TC-735 the status data has the agent run counts of each active story from its run log, and leaves out a story without runs', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { key: 'TASK-0001' }));
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0003' }));
  const write = async (key: string, events: Record<string, unknown>[]): Promise<void> => {
    const file = h.paths.runLog(key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${events.map((event) => JSON.stringify(event)).join('\n')}\n`);
  };
  await write('TASK-0001', [
    end('TASK-0001', { unit: 'TASK-0001:analyze-repository:1', resultValid: false }),
    end('TASK-0001', { unit: 'TASK-0001:repair-result:1', resultValid: true }),
    end('TASK-0001', { unit: 'TASK-0001-01:implement-part:1', status: 'timeout', resultValid: false }),
  ]);
  await write('TASK-0002', [end('TASK-0002', { unit: 'TASK-0002:analyze-requirements:1' })]);
  const status = await h.orch.leadStatus();
  assert.deepEqual(status.runs, [
    { storyKey: 'TASK-0001', stats: { total: 3, repairs: 1, failed: 2 } },
    { storyKey: 'TASK-0002', stats: { total: 1, repairs: 0, failed: 0 } },
  ]);
  const text = formatLeadStatus(status, h.clock.now(), cfgOf()).join('\n');
  assert.match(text, /Agent runs:\n {2}TASK-0001 {2}3 runs, 1 repair, 2 failed\n {2}TASK-0002 {2}1 run/);
  assert.doesNotMatch(text, /Agent runs:[\s\S]*TASK-0003/);
});
