import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropKnowledgeAnswers, keepKnowledgeAnswers, readKnowledgeAnswers } from '../../src/actions/knowledge-answers.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { featureStart, makeHarness } from './harness.ts';

const KEY = 'TASK-0001';
const ANSWERS = { round: 1, answers: [{ questionId: 'APPROVE-1', text: 'approve' }] };

test('the kept answers of an approval survive a kill and are used by the knowledge step without answers (NFR-04)', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const dir = h.paths.storyDir(KEY);
  const withAnswers: Action = { kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 2, answers: ANSWERS };
  await keepKnowledgeAnswers(dir, [{ kind: 'log', storyKey: KEY, event: 'x' }, withAnswers]);
  assert.deepEqual(await readKnowledgeAnswers(dir), ANSWERS);
  // After the kill the story rule asks for the knowledge step again, now without the answers.
  await h.executor.execute([{ ...withAnswers, answers: undefined, round: 3 } as unknown as Action]);
  assert.deepEqual(h.knowledge.calls.of('answer').map((call) => call.args[2]), [ANSWERS]);
  await assert.rejects(access(join(dir, 'knowledge-answers.json')), { code: 'ENOENT' });
});

test('the kept answers are ignored when the file is missing or not valid', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const dir = h.paths.storyDir(KEY);
  assert.equal(await readKnowledgeAnswers(dir), undefined);
  await dropKnowledgeAnswers(dir);
  await keepKnowledgeAnswers(dir, []);
  assert.equal(await readKnowledgeAnswers(dir), undefined);
});
