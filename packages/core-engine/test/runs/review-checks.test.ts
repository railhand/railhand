import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReviewCheck } from '@railhand/core-api';
import { runGates } from '../../src/gates/runner.ts';
import { CORE_REVIEWS, plannedReviews, selectReviewChecks } from '../../src/runs/review-checks.ts';
import { at, FakeReviewer, finding, gateDeps, gateInput, makeRepo, writeFiles } from '../gates/helpers.ts';

const KOTLIN: ReviewCheck = { id: 'kt-check', description: 'Kotlin rules', prompt: 'review-kotlin', role: 'quality-engineer', appliesTo: ['**/*.kt'] };
const EVERYTHING: ReviewCheck = { id: 'all-check', description: 'All files', prompt: 'review-all', role: 'quality-engineer', appliesTo: ['**/*'] };

test('TC-620 a review check that returns one HIGH finding adds the finding and changes no other result', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const reviewer = new FakeReviewer({ 'review-kotlin': [finding('HIGH', 'plugin-rule')] });
  const results = await runGates(await gateInput(t, repo, { gates: [6], reviewChecks: [KOTLIN] }), gateDeps({ agents: reviewer }));
  const gate = at(results, 0);
  assert.equal(results.length, 1);
  assert.equal(gate.status, 'PASSED');
  const plugin = gate.reviews?.find((review) => review.id === 'kt-check');
  assert.ok(plugin);
  assert.equal(plugin.origin, 'plugin');
  assert.deepEqual(plugin.findings.map((entry) => `${entry.severity}:${entry.ruleId}`), ['HIGH:plugin-rule']);
  assert.deepEqual(gate.checks.map((check) => `${check.id}:${check.status}`), ['review-code-spec:PASSED', 'review-code-standards:PASSED', 'kt-check:PASSED']);
});

test('TC-620 a review check that applies to no changed file does not run', () => {
  assert.deepEqual(selectReviewChecks([KOTLIN], ['docs/readme.md']), []);
  assert.deepEqual(selectReviewChecks([KOTLIN], ['docs/readme.md', 'src/main/App.kt']), [KOTLIN]);
});

test('TC-620 the plan has the two fixed reviews first, then each applying check once', () => {
  assert.deepEqual(plannedReviews([], ['a.md']), [...CORE_REVIEWS]);
  const planned = plannedReviews([KOTLIN, EVERYTHING, { ...KOTLIN, id: 'kt-second' }], ['src/App.kt']);
  assert.deepEqual(
    planned.map((entry) => `${entry.id}:${entry.promptId}:${entry.origin}`),
    ['review-code-spec:review-code-spec:core', 'review-code-standards:review-code-standards:core', 'kt-check:review-kotlin:plugin', 'all-check:review-all:plugin'],
  );
});
