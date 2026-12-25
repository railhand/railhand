import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import type { RebaseDone } from '../../src/workflow/types.ts';
import { buildCfg } from '../builders.ts';
import { find, kinds, must, NOW } from './helpers.ts';
import { KEY, obsWith, part, partGates, partRebase, partUnit, report, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();
const result = { summary: 'done', changedFiles: ['a.kt'], notes: [] };
const pass = [report(2, 'PASSED'), report(3, 'PASSED')];

/** The outcome of the check step: the fetch found out if the default branch moved. */
function check(partNumber: number, moved: boolean, round = 1): RebaseDone {
  return { ...partRebase(partNumber, [], round, moved ? 'abc123 other change' : undefined), check: true, moved };
}

test('FIXING goes to GATES after a fix unit, and the gates run', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'GATES' })]);
  const actions = decide(record, obsWith({}, { outcomes: [partUnit(1, 'fix-gate', result)] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['set-part-state', 'run-code-gates']);
  assert.equal(must(actions, 'set-part-state').to, 'GATES');
  assert.equal(must(actions, 'run-code-gates').stage, 'fix');
});

test('a part in FIXING from a pull request fix also goes to GATES, and the next gate failure comes back to FIXING', () => {
  const fixing = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: 'https://github.yourcompany.example/yourcompany/sample/pull/7' } })]);
  const first = decide(fixing, obsWith({}, { outcomes: [partUnit(1, 'fix-gate', result)] }), cfg, NOW);
  assert.equal(must(first, 'set-part-state').to, 'GATES');
  const gates = storyWith('IMPLEMENTING', [part(1, 'GATES', { pr: { number: 7, url: 'x' } })]);
  const failed = decide(gates, obsWith({}, { outcomes: [partGates(1, 'fix', [report(3, 'FAILED')])] }), cfg, NOW);
  assert.equal(must(failed, 'set-part-state').to, 'FIXING');
  assert.equal(must(failed, 'set-part-state').stateBefore, 'GATES');
});

test('after the pre-pr gates a part without a pull request first checks if the default branch moved', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES')]);
  const actions = decide(record, obsWith({}, { outcomes: [partUnit(1, 'implement-part', result), partGates(1, 'pre-pr', pass)] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['commit-push', 'set-part-state', 'rebase']);
  assert.equal(must(actions, 'commit-push').push, false);
  assert.equal(must(actions, 'set-part-state').to, 'AI_REVIEW');
  assert.equal(must(actions, 'rebase').step, 'check');
  assert.equal(find(actions, 'run-code-gates'), undefined, 'the review waits for the check');
});

test('AI_REVIEW goes to REBASING when the default branch moved before the pull request', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]);
  const outcomes = [partGates(1, 'pre-pr', pass), check(1, true)];
  const actions = decide(record, obsWith({}, { outcomes }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['set-part-state', 'create-checkout', 'rebase']);
  const state = must(actions, 'set-part-state');
  assert.equal(state.to, 'REBASING');
  assert.equal(state.stateBefore, 'AI_REVIEW');
  assert.deepEqual(state.handle, outcomes.map((outcome) => outcome.id), 'the check and the old gates are used, so the rebase starts clean');
  assert.equal(must(actions, 'rebase').step, 'start');
  assert.equal(must(actions, 'create-checkout').from, 'default', 'the branch is not on the remote yet');
});

test('a check that finds nothing goes on with the review, and the check outcome does not start a rebase', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'pre-pr', pass), check(1, false)] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['run-code-gates']);
  assert.equal(must(actions, 'run-code-gates').stage, 'review');
});

test('the check is not repeated without a limit when the default branch keeps moving', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES')]);
  const obs = obsWith({}, { outcomes: [partGates(1, 'pre-pr', pass)], rounds: { [`rebase@1`]: 3 * cfg.limits.maxFixRounds } });
  const actions = decide(record, obs, cfg, NOW);
  assert.equal(find(actions, 'rebase'), undefined);
  assert.equal(must(actions, 'run-code-gates').stage, 'review');
});

test('REBASING returns to AI_REVIEW when the rebase came from AI_REVIEW and the pre-pr gates passed', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'AI_REVIEW' })]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'pre-pr', pass)] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['commit-push', 'set-part-state', 'run-code-gates']);
  assert.equal(must(actions, 'commit-push').push, false, 'no push before the pull request');
  assert.equal(must(actions, 'set-part-state').to, 'AI_REVIEW');
  assert.equal(must(actions, 'run-code-gates').stage, 'review');
});

test('a clean rebase before the pull request runs the gates again, and a conflict starts resolve-conflicts', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'AI_REVIEW' })]);
  const clean = decide(record, obsWith({}, { outcomes: [partRebase(1, [], 2)] }), cfg, NOW);
  assert.equal(must(clean, 'run-code-gates').stage, 'fix');
  const conflict = decide(record, obsWith({}, { outcomes: [partRebase(1, ['a.kt'], 2)] }), cfg, NOW);
  assert.equal(must(conflict, 'run-unit').promptId, 'resolve-conflicts');
});

test('a rebase from a pull request state still returns through Gate 6 and the push', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'HUMAN_REVIEW', pr: { number: 7, url: 'x' } })]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'pre-pr', pass)] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['commit-push', 'run-code-gates']);
  assert.equal(KEY, 'TASK-0001');
});

test('TC-359 after Gate 6 passes without a pull request the next action checks the default branch before the push', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]);
  const outcomes = [partUnit(1, 'implement-part', result), partGates(1, 'review', [report(6, 'PASSED')])];
  const actions = decide(record, obsWith({}, { outcomes }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['rebase']);
  assert.equal(must(actions, 'rebase').step, 'check');
  assert.equal(find(actions, 'commit-push'), undefined);
  assert.equal(find(actions, 'run-unit'), undefined);
});

test('TC-359 a final check without a change pushes and asks for the pull request description', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]);
  const outcomes = [partUnit(1, 'implement-part', result), partGates(1, 'review', [report(6, 'PASSED')]), check(1, false, 2)];
  const actions = decide(record, obsWith({}, { outcomes }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['commit-push', 'run-unit']);
  assert.equal(must(actions, 'commit-push').push, true);
  assert.equal(must(actions, 'run-unit').promptId, 'write-pr-description');
  assert.equal(find(actions, 'run-code-gates'), undefined);
});

test('TC-359 a final check that finds the default branch moved starts a rebase before the push', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]);
  const outcomes = [partUnit(1, 'implement-part', result), partGates(1, 'review', [report(6, 'PASSED')]), check(1, true, 2)];
  const actions = decide(record, obsWith({}, { outcomes }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['set-part-state', 'create-checkout', 'rebase']);
  assert.equal(must(actions, 'set-part-state').to, 'REBASING');
  assert.equal(must(actions, 'set-part-state').stateBefore, 'AI_REVIEW');
  assert.equal(must(actions, 'rebase').step, 'start');
  assert.equal(find(actions, 'commit-push'), undefined);
});

test('the key of the dependency write of a Gate 5 conflict does not change when the record is saved', () => {
  const failed = report(5, 'FAILED', { conflicts: [{ path: 'src/x.kt', part: 1 }] });
  const make = (revision: number) => decide(storyWith('IMPLEMENTING', [part(1, 'CODING'), part(2, 'GATES')], { revision }), obsWith({}, { outcomes: [partGates(2, 'fix', [failed], 2)] }), buildCfg({ limits: { maxParallelParts: 2 } }), NOW);
  assert.equal(must(make(3), 'set-dependencies').idempotencyKey, must(make(11), 'set-dependencies').idempotencyKey);
  const later = decide(storyWith('IMPLEMENTING', [part(1, 'CODING'), part(2, 'GATES')]), obsWith({}, { outcomes: [partGates(2, 'fix', [failed], 3)] }), buildCfg({ limits: { maxParallelParts: 2 } }), NOW);
  assert.notEqual(must(later, 'set-dependencies').idempotencyKey, must(make(3), 'set-dependencies').idempotencyKey);
});
