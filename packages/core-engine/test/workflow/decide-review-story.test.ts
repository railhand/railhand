import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { KEY, buildCfg, buildObs, knowledgeDone, readyRecord, review, unitDone } from '../builders.ts';
import { NOW, find, kinds, must } from './helpers.ts';

const cfg = buildCfg();
const URL = 'https://github.yourcompany.example/o/r/pull/1';

function declared(state: 'ANALYZING' | 'REVIEWING') {
  return readyRecord(state, { kind: 'review', pullRequestUrl: URL });
}

test('a story of type review goes to REVIEWING at once, with no analysis and no question', () => {
  const actions = decide(declared('ANALYZING'), buildObs(), cfg, NOW);
  assert.deepEqual(kinds(actions), ['set-state']);
  assert.equal(must(actions, 'set-state').to, 'REVIEWING');
});

test('the result of the model never changes a declared review request: kind feature with questions gives no question round and no spec', () => {
  const outcome = unitDone('analyze-requirements', review({ kind: 'feature', questions: [{ id: 'Q-1', title: 'Which one?', context: 'c', options: [], recommended: '' }], dorChecks: [{ id: 'goal', passed: false, note: 'No goal' }] }));
  const actions = decide(declared('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.equal(find(actions, 'post-questions'), undefined);
  assert.equal(must(actions, 'set-state').to, 'REVIEWING');
  assert.deepEqual(must(actions, 'set-state').handle, [outcome.id], 'the outcome is used and nothing else changes');
});

test('the analysis of a declared review runs after the knowledge step, and its questions are ignored', () => {
  const record = declared('REVIEWING');
  record.handled.commentIds.length = 0;
  const read = { id: `${KEY}:review-read:1`, seq: 1, step: 'review-read' as const, ok: true as const, promptId: 'review-read', round: 1, finishedAt: NOW.toISOString(), headSha: 'abc', noIssue: false };
  const ready = knowledgeDone({ status: 'ready', versions: {} });
  assert.deepEqual(kinds(decide(record, buildObs({ outcomes: [read] }), cfg, NOW)), ['prepare-knowledge']);
  const afterKnowledge = decide(record, buildObs({ outcomes: [read, ready] }), cfg, NOW);
  assert.equal(must(afterKnowledge, 'run-unit').promptId, 'analyze-requirements');
  const questions = review({ questions: [{ id: 'Q-1', title: 'Which one?', context: 'c', options: [], recommended: '' }] });
  const analysed = unitDone('analyze-requirements', questions);
  const next = decide(readyRecord('REVIEWING', { kind: 'review', pullRequestUrl: URL }), buildObs({ outcomes: [read, analysed] }), cfg, NOW);
  assert.deepEqual(kinds(next), ['write-requirements', 'review-gates']);
  assert.equal(find(next, 'post-questions'), undefined);
  assert.equal(must(next, 'write-requirements').review.requirements[0]?.id, 'REQ-001');
});
