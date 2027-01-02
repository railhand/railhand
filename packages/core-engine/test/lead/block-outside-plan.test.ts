import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { saveOutcome } from '../../src/actions/outcomes.ts';
import { outsidePlanMarker } from '../../src/workflow/part-helpers.ts';
import { buildPartRecord, buildRecord } from '../builders.ts';
import { partGates, report } from '../workflow/parts-helpers.ts';
import { makeLeadHarness } from './harness.ts';

test('TC-453 a block of the Team Lead names the files outside the plan in the notification and in the tracker (AC-408.10)', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'GATES', subTaskKey: 'TASK-0001-01' })] });
  const h = await makeLeadHarness(t, record);
  await h.tracker.upsertSubTask('TASK-0001', buildSubTaskInput(1));
  const touches = 'build/out.txt is not in the touches of part 1';
  const gate5 = report(5, 'FAILED', { name: 'Safety', reason: `touches: ${touches}`, checks: [{ id: 'touches', status: 'FAILED', reason: touches }] });
  await saveOutcome(h.paths.storyDir('TASK-0001'), partGates(1, 'fix', [gate5]), h.clock.now());
  await h.run([{ type: 'block', storyKey: 'TASK-0001', partNumber: 1, rule: 'LEAD-NO-PROGRESS', reason: 'no-progress: failed checks stayed at 1', reportBy: 'template', inputs: {} }]);
  const notification = h.notifier.ofKind('blocked')[0];
  assert.match(notification?.report ?? '', /- Gate 5 \(Safety\) FAILED: touches: build\/out\.txt is not in the touches of part 1\n/);
  assert.match(notification?.report ?? '', /add a requirement to the story TASK-0001/);
  assert.equal(notification?.action, 'Gate 5: files outside the plan. Read the report, then resume or cancel the story');
  const posted = h.tracker.calls.of('postMessage')[0];
  assert.match(JSON.stringify(posted), /build\/out\.txt is not in the touches/);
  assert.ok((await h.record()).handled.commentIds.includes(outsidePlanMarker('TASK-0001', 1)));
});
