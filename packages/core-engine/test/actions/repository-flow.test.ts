import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';

const KEY = 'TASK-0001';
const REPOSITORY = 'github:railhand/railhand';
const CATALOG = { railhand: REPOSITORY };

async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 8): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    const { actions } = await h.tick(KEY);
    if (actions.length === 0) break;
  }
  return h.record(KEY);
}

function startWithoutRepository() {
  const request = featureStart();
  delete request.repository;
  return request;
}

test('TC-2319 an analysis result with a catalog short form reaches SPEC_DRAFTING without a repository question', async (t) => {
  const h = await makeHarness(t, { codeHost: true, catalog: CATALOG });
  h.units.queue('analyze-requirements', review({ targetRepository: 'railhand/railhand' }));
  await h.start(startWithoutRepository());
  const record = await until(h, (entry) => entry.state === 'SPEC_DRAFTING');
  assert.equal(record.state, 'SPEC_DRAFTING');
  assert.equal(record.repository, REPOSITORY);
  assert.equal(h.tracker.questionRounds(KEY).length, 0);
  const requirements = await readFile(join(h.paths.storyDir(KEY), 'requirements.md'), 'utf8');
  assert.match(requirements, /Target repository: github:railhand\/railhand/);
});

test('TC-2319 the answer to Q-REPOSITORY is saved once and the next analysis reaches SPEC_DRAFTING', async (t) => {
  const h = await makeHarness(t, { codeHost: true });
  const first = review();
  delete first.targetRepository;
  h.units.queue('analyze-requirements', first, review());
  await h.start(startWithoutRepository());
  const waiting = await until(h, (entry) => entry.state === 'NEEDS_REFINEMENT');
  assert.equal(waiting.repository, undefined);
  assert.ok(h.tracker.questionRounds(KEY)[0]?.questions.some((question) => question.id === 'Q-REPOSITORY'));
  h.tracker.setAnswers(KEY, { round: 1, answers: [{ questionId: 'Q-REPOSITORY', text: 'A: https://github.yourcompany.example/railhand/railhand' }] });
  h.tracker.pushSignal(KEY, { kind: 'answered' });
  const answered = await until(h, (entry) => entry.state === 'ANALYZING' && entry.repository === REPOSITORY);
  assert.equal(answered.repository, REPOSITORY);
  assert.equal(answered.counters.refinementRounds, 1);
  h.tracker.clearSignals(KEY);
  const record = await until(h, (entry) => entry.state === 'SPEC_DRAFTING');
  assert.equal(record.state, 'SPEC_DRAFTING');
  assert.equal(record.repository, REPOSITORY);
  assert.equal(record.counters.refinementRounds, 1);
  assert.equal(h.tracker.questionRounds(KEY).filter((round) => round.questions.some((question) => question.id === 'Q-REPOSITORY')).length, 1);
  const decisions = await readFile(join(h.paths.storyDir(KEY), 'decisions.md'), 'utf8');
  assert.match(decisions, /Answer: A: https:\/\/github\.yourcompany\.example\/railhand\/railhand/);
});
