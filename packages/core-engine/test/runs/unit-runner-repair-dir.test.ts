import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeRunner, VALID_AGENT_RESULT, VALID_FINDINGS, writes } from './helpers.ts';

test('TC-603 two repair runs of the same story and round use two run directories and keep both prompts', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"summary": 1}'), writes(VALID_AGENT_RESULT), writes('{"findings": 5}'), writes(VALID_FINDINGS)] });
  const spec = await kit.runner.run(kit.input({ promptId: 'write-spec', variables: { issueKey: 'TASK-0001' } }));
  const review = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.ok(spec.ok && review.ok);
  const repairs = kit.agent.inputs.filter((input) => input.unit.promptId === 'repair-result');
  assert.equal(repairs.length, 2);
  assert.notEqual(repairs[0]?.runDir, repairs[1]?.runDir);
  assert.match(await readFile(join(repairs[0]?.runDir ?? '', 'prompt.md'), 'utf8'), /Repair \{"summary": 1\}/);
  assert.match(await readFile(join(repairs[1]?.runDir ?? '', 'prompt.md'), 'utf8'), /Repair \{"findings": 5\}/);
  assert.match(repairs[0]?.runDir ?? '', /repair-result-1-after-write-spec$/);
  assert.match(repairs[1]?.runDir ?? '', /repair-result-1-after-review-spec$/);
});
