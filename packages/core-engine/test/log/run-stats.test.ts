import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatRunStats, runStatsOfEvents } from '../../src/log/run-stats.ts';

const end = (fields: Record<string, unknown>): Record<string, unknown> => ({
  kind: 'agent-run-end',
  storyKey: 'TASK-0001',
  unit: 'TASK-0001:write-spec:1',
  status: 'completed',
  resultValid: true,
  ...fields,
});

test('TC-639 runStatsOfEvents counts total, repair-result and failed agent-run-end events and ignores other events', () => {
  const events = [
    { kind: 'agent-run', unit: 'TASK-0001:repair-result:1', promptId: 'repair-result' },
    end({ unit: 'TASK-0001:analyze-repository:1', resultValid: false }),
    end({ unit: 'TASK-0001:repair-result:1', resultValid: true }),
    end({ unit: 'TASK-0001-01:implement-part:1', status: 'crashed', resultValid: false }),
    end({ unit: 'TASK-0001-01:implement-part:2', status: 'stalled', resultValid: false }),
    end({ unit: 'TASK-0001-01:repair-result:2', status: 'completed', resultValid: false }),
    end({ unit: 'TASK-0001-01:implement-part:3', status: 'completed', resultValid: true }),
    { kind: 'unit-end', status: 'failed' },
  ];
  assert.deepEqual(runStatsOfEvents(events), { total: 6, repairs: 2, failed: 4 });
});

test('TC-639 runStatsOfEvents returns undefined when there is no agent-run-end event and handles promptId fallback', () => {
  assert.equal(runStatsOfEvents([]), undefined);
  assert.equal(runStatsOfEvents([{ kind: 'agent-run', unit: 'TASK-0001:write-spec:1' }]), undefined);
  assert.deepEqual(runStatsOfEvents([end({ unit: 'repair', promptId: 'repair-result' })]), { total: 1, repairs: 1, failed: 0 });
  assert.deepEqual(runStatsOfEvents([{ kind: 'agent-run-end', storyKey: 'TASK-0001', status: 'completed' }]), { total: 1, repairs: 0, failed: 0 });
});

test('TC-639 formatRunStats uses grouped numbers, singular/plural words and omits zero repair or failed counts', () => {
  assert.equal(formatRunStats({ total: 1, repairs: 0, failed: 0 }), '1 run');
  assert.equal(formatRunStats({ total: 12, repairs: 0, failed: 0 }), '12 runs');
  assert.equal(formatRunStats({ total: 12, repairs: 1, failed: 0 }), '12 runs, 1 repair');
  assert.equal(formatRunStats({ total: 12, repairs: 2, failed: 3 }), '12 runs, 2 repairs, 3 failed');
  assert.equal(formatRunStats({ total: 1200, repairs: 0, failed: 1 }), '1,200 runs, 1 failed');
});
