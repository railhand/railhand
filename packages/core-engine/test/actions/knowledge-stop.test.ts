import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { keepKnowledgeAnswers, readKnowledgeAnswers } from '../../src/actions/knowledge-answers.ts';
import { outcomesDir } from '../../src/actions/outcomes.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { featureStart, makeHarness } from './harness.ts';

const KEY = 'TASK-0001';
const ANSWERS = { round: 1, answers: [{ questionId: 'APPROVE-1', text: 'approve' }] };
const PREPARE: Action = { kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 1 };

test('TC-501 the knowledge step gives the signal of its running unit to the knowledge service', async (t) => {
  const controller = new AbortController();
  const ids: string[] = [];
  const h = await makeHarness(t, {
    signalOf: (id) => {
      ids.push(id);
      return controller.signal;
    },
  });
  await h.start(featureStart());
  await h.executor.execute([PREPARE]);
  assert.deepEqual(ids, [`${KEY}:knowledge:1`]);
  const options = h.knowledge.calls.of('prepare')[0]?.args[2] as { signal?: AbortSignal } | undefined;
  assert.equal(options?.signal, controller.signal);
});

test('TC-716 a knowledge step that was stopped saves no outcome and keeps the answers of the person', async (t) => {
  const controller = new AbortController();
  const h = await makeHarness(t, { signalOf: () => controller.signal });
  await h.start(featureStart());
  const dir = h.paths.storyDir(KEY);
  const withAnswers: Action = { kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 2, answers: ANSWERS };
  await keepKnowledgeAnswers(dir, [withAnswers]);
  h.knowledge.prepare = () => {
    controller.abort();
    return Promise.resolve({ status: 'blocked', reason: 'The step was stopped' });
  };
  await h.executor.execute([withAnswers]);
  assert.deepEqual(await readdir(outcomesDir(dir)).catch(() => []), [], 'a stop leaves no outcome, so decide runs the step again');
  assert.deepEqual(await readKnowledgeAnswers(dir), ANSWERS, 'the answers stay for the next try');
});
