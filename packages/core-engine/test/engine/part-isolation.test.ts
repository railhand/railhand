import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statusMark } from '../../src/workflow/status-sync.ts';
import { buildPartRecord } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';

const KEY = 'TASK-0001';

test('TC-376 a waiting status write of part 1 does not stop the plan unit of part 2', async (t) => {
  const h = await makeEngine(t);
  const parts = [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: `${KEY}-01` }), buildPartRecord({ number: 2, state: 'PLANNING', subTaskKey: `${KEY}-02` })];
  // The Team Lead saved a wait after a failed status write of part 1, and the status is still open.
  const due = [{ unit: statusMark(`${KEY}-01`), time: h.clock.now().toISOString() }, { unit: `${KEY}-01:set-part-state:1`, time: '2026-10-28T10:30:00.000Z' }];
  await h.addStory(buildRecord('IMPLEMENTING', { parts, due }));
  const writes: string[] = [];
  h.tracker.setStatus = (issueKey, status) => {
    writes.push(issueKey);
    return Promise.resolve({ status });
  };
  const report = await h.orch.tick();
  assert.deepEqual(writes, [], 'the status write of part 1 waits');
  assert.deepEqual(report.failedStories, [KEY]);
  assert.deepEqual(report.started, [`${KEY}-02:write-plan:1`]);
});
