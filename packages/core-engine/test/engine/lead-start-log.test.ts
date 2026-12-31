import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRunLog } from '../../src/log/run-log.ts';
import { buildRecord, makeEngine } from './helpers.ts';

type Harness = Awaited<ReturnType<typeof makeEngine>>;

async function startEvent(h: Harness, key: string): Promise<Record<string, unknown> | undefined> {
  return (await readRunLog(h.paths.runLog(key))).find((event) => event.kind === 'lead-decision' && event.action === 'start');
}

test('TC-739 each unit start is a lead decision in the run log, with LEAD-STARVATION for a unit that waited too long', async (t) => {
  const h = await makeEngine(t, { config: { limits: { maxParallelRuns: 2 } } });
  h.orch.setKillSwitch(true);
  await h.addStory(buildRecord('ANALYZING'));
  await h.orch.tick();
  h.clock.advance(9 * 3_600_000);
  h.orch.setKillSwitch(false);
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  await h.orch.tick();
  await h.orch.stop();
  const starved = await startEvent(h, 'TASK-0001');
  assert.equal(starved?.rule, 'LEAD-STARVATION');
  assert.equal(starved.unit, 'TASK-0001:knowledge:1');
  assert.deepEqual(starved.inputs, { tier: 6, storyPriority: 3, readySince: '2026-10-28T10:00:00.000Z' });
  const normal = await startEvent(h, 'TASK-0002');
  assert.equal(normal?.rule, 'LEAD-START');
  assert.equal(normal.reason, 'tier 6: analysis and knowledge');
});
