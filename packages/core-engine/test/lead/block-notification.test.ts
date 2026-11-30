import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failureOf } from './helpers.ts';
import { makeLeadHarness } from './harness.ts';

test('a block that runs again after a kill (decision saved, state not changed) sends the notification once', async (t) => {
  const h = await makeLeadHarness(t);
  const failure = failureOf({ kind: 'permanent', state: 'IMPLEMENTING' });
  const block = { type: 'block' as const, storyKey: 'TASK-0001', rule: 'LEAD-PERMANENT' as const, reason: 'A permanent error.', reportBy: 'template' as const, failure, inputs: {} };
  await h.run([block]);
  assert.equal(h.notifier.ofKind('blocked').length, 1);
  const saved = await h.record();
  await h.save({ ...saved, state: 'IMPLEMENTING', decisions: saved.decisions.map((decision) => ({ ...decision, applied: false })) });
  await h.run([block]);
  assert.equal(h.notifier.ofKind('blocked').length, 1, 'the key of the first run is found again');
});
