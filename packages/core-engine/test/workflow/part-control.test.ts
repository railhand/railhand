import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg, buildRecord } from '../builders.ts';
import { find, findAll, kinds, must, NOW } from './helpers.ts';
import { obsWith, part, partRebase, partUnit, pullRequest, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();
const result = { summary: 'done', changedFiles: [], notes: [] };

function counters(rebaseRounds: number, gateRounds = 0): { gateRounds: number; ciRounds: number; botRounds: number; rebaseRounds: number; replans: number } {
  return { gateRounds, ciRounds: 0, botRounds: 0, rebaseRounds, replans: 0 };
}

function rebasing(rounds = 0) {
  return storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url }, counters: counters(rounds) })]);
}

test('TC-333 a pull request in conflict starts the rebase and returns to the state before', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'PR_REVIEW', { pr: { number: 7, url: pullRequest().url } })]);
  const obs = obsWith({ 1: { number: 1, pr: pullRequest({ mergeable: false }), delivery: {} } });
  const start = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(start), ['set-part-state', 'create-checkout', 'rebase']);
  assert.equal(must(start, 'set-part-state').stateBefore, 'PR_REVIEW');
  assert.equal(must(start, 'rebase').step, 'start');
  const behind = obsWith({ 1: { number: 1, pr: pullRequest({ behind: true }), requireUpToDate: true } });
  assert.equal(must(decide(record, behind, cfg, NOW), 'set-part-state').to, 'REBASING');
  const loose = obsWith({ 1: { number: 1, pr: pullRequest({ behind: true }), requireUpToDate: false, requiredChecks: [] } });
  assert.equal(find(decide(record, loose, cfg, NOW), 'rebase'), undefined);
});

test('TC-333 a conflict goes to resolve-conflicts, then the rebase continues, then the gates run', () => {
  const conflict = partRebase(1, ['src/a.kt', 'src/b.kt'], 1, 'abc1234 Change a');
  const resolve = decide(rebasing(), obsWith({}, { outcomes: [conflict] }), cfg, NOW);
  const unit = must(resolve, 'run-unit');
  assert.equal(unit.promptId, 'resolve-conflicts');
  assert.equal(unit.partCounter, 'rebaseRounds');
  assert.equal(unit.variables?.conflictedFiles, 'src/a.kt\nsrc/b.kt');
  assert.equal(unit.variables.newCommits, 'abc1234 Change a');
  const next = decide(rebasing(1), obsWith({}, { outcomes: [conflict, partUnit(1, 'resolve-conflicts', result)] }), cfg, NOW);
  assert.deepEqual(kinds(next), ['rebase']);
  assert.equal(must(next, 'rebase').step, 'continue');
  const clean = decide(rebasing(1), obsWith({}, { outcomes: [conflict, partUnit(1, 'resolve-conflicts', result), partRebase(1, [], 2)] }), cfg, NOW);
  assert.equal(must(clean, 'run-code-gates').stage, 'fix');
});

test('TC-333 after the gates the rebase pushes with force-with-lease, comments the files and restores the state', () => {
  const outcomes = [partRebase(1, ['src/a.kt'], 1), partUnit(1, 'resolve-conflicts', result), partRebase(1, [], 2), { id: 'TASK-0001-01:gate-6:1', seq: 900, promptId: 'gate-6', round: 1, partNumber: 1, finishedAt: '2026-10-28T10:00:00.000Z', step: 'gates' as const, ok: true as const, results: [{ gate: 6 as const, status: 'PASSED' as const, command: '', durationMs: 1, excerpt: '', reason: 'ok', findings: [] }] }];
  const actions = decide(rebasing(1), obsWith({}, { outcomes }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['commit-push', 'post-pr-comment', 'set-part-state']);
  assert.equal(must(actions, 'commit-push').force, true);
  assert.equal(must(actions, 'commit-push').push, true);
  assert.match(must(actions, 'post-pr-comment').body, /src\/a\.kt/);
  assert.equal(must(actions, 'set-part-state').to, 'PR_REVIEW');
});

test('TC-333 the rebase rounds go back to 0 when the part returns from REBASING, so a later conflict has its own rounds', () => {
  const outcomes = [partRebase(1, ['src/a.kt'], 1), partUnit(1, 'resolve-conflicts', result), partRebase(1, [], 2), { id: 'TASK-0001-01:gate-6:1', seq: 900, promptId: 'gate-6', round: 1, partNumber: 1, finishedAt: '2026-10-28T10:00:00.000Z', step: 'gates' as const, ok: true as const, results: [{ gate: 6 as const, status: 'PASSED' as const, command: '', durationMs: 1, excerpt: '', reason: 'ok', findings: [] }] }];
  const back = must(decide(rebasing(2), obsWith({}, { outcomes }), cfg, NOW), 'set-part-state');
  assert.equal(back.patch?.counters?.rebaseRounds, 0);
});

test('TC-333 at the rebase round limit the part is BLOCKED with the unresolved files', () => {
  const actions = decide(rebasing(3), obsWith({}, { outcomes: [partRebase(1, ['src/a.kt', 'src/b.kt'])] }), cfg, NOW);
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
  assert.match(must(actions, 'notify').notification.report ?? '', /src\/b\.kt/);
});

test('TC-334 the needs-refinement signal asks one round and the answers return the story to ANALYZING', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'CODING')]);
  const obs = obsWith({}, { signals: [{ kind: 'needs-refinement' }], outcomes: [partUnit(1, 'implement-part', result)] });
  const actions = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(actions).filter((kind) => kind !== 'schedule'), ['post-questions', 'notify', 'set-state']);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'NEEDS_REFINEMENT');
  assert.equal(state.stateBefore, 'ANALYZING');
  const asked = storyWith('NEEDS_REFINEMENT', [part(1, 'CODING')], { stateBefore: 'ANALYZING' });
  asked.handled.commentIds.push('railhand:TASK-0001:round-1');
  const answered = decide(asked, obsWith({}, { signals: [{ kind: 'answered' }], answers: { round: 1, answers: [{ questionId: 'Q-REFINE', text: 'Change the limit' }] } }), cfg, NOW);
  assert.equal(must(answered, 'set-state').to, 'ANALYZING');
  assert.equal(must(answered, 'record-decisions').entries.length, 1);
});

test('TC-334 the signal has no effect in the early states or after the end', () => {
  for (const state of ['ANALYZING', 'DONE', 'CANCELLED'] as const) {
    const actions = decide(buildRecord(state), obsWith({}, { signals: [{ kind: 'needs-refinement' }] }), cfg, NOW);
    assert.equal(find(actions, 'post-questions'), undefined, state);
  }
});

test('TC-335 cancel stops the parts first, comments the open PR, keeps branches and sets CANCELLED', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'CODING'), part(2, 'PR_REVIEW', { pr: { number: 7, url: pullRequest().url } }), part(3, 'DONE')]);
  const obs = obsWith({ 2: { number: 2, pr: pullRequest() } }, { signals: [{ kind: 'cancel' }] });
  const actions = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(actions), ['stop-runs', 'post-pr-comment', 'remove-checkout', 'remove-checkout', 'set-part-state', 'set-part-state', 'set-state']);
  assert.deepEqual(must(actions, 'stop-runs').parts, [1, 2]);
  assert.equal(must(actions, 'post-pr-comment').body, 'Stopped by cancel.');
  assert.deepEqual(findAll(actions, 'set-part-state').map((action) => action.to), ['CANCELLED', 'CANCELLED']);
  assert.equal(must(actions, 'set-state').to, 'CANCELLED');
  assert.equal(decide(storyWith('CANCELLED', []), obsWith({}, { signals: [{ kind: 'cancel' }] }), cfg, NOW).length, 0);
});

test('TC-335 resume of a blocked part resets the counter at its limit and returns to the state before', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'FIXING', counters: counters(0, 3) })]);
  const actions = decide(record, obsWith({ 1: { number: 1, signals: [{ kind: 'resume' }] } }), cfg, NOW);
  const state = must(actions, 'set-part-state');
  assert.equal(state.to, 'FIXING');
  assert.deepEqual(state.patch?.counters, { gateRounds: 0 });
  const story = decide(record, obsWith({}, { signals: [{ kind: 'resume' }] }), cfg, NOW);
  assert.equal(must(story, 'set-part-state').to, 'FIXING');
  assert.deepEqual(decide(record, obsWith({}), cfg, NOW), []);
});

test('TC-335 resume of a part that the Team Lead blocked before the limit resets the loop with the highest count (AC-703.3)', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'FIXING', counters: counters(0, 2) })]);
  const state = must(decide(record, obsWith({ 1: { number: 1, signals: [{ kind: 'resume' }] } }), cfg, NOW), 'set-part-state');
  assert.deepEqual(state.patch?.counters, { gateRounds: 0 });
  const none = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'PLANNING', counters: counters(0, 0) })]);
  assert.deepEqual(must(decide(none, obsWith({ 1: { number: 1, signals: [{ kind: 'resume' }] } }), cfg, NOW), 'set-part-state').patch?.counters, {});
});

test('TC-335 resume of a blocked story returns to the state before and resets the counter at its limit', () => {
  const record = buildRecord('BLOCKED', { stateBefore: 'SPEC_DRAFTING', counters: { refinementRounds: 5, specFixRounds: 3, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const state = must(decide(record, obsWith({}, { signals: [{ kind: 'resume' }] }), cfg, NOW), 'set-state');
  assert.equal(state.to, 'SPEC_DRAFTING');
  assert.deepEqual(state.patch?.counters, { refinementRounds: 0, specFixRounds: 0 });
});

test('resume resets the spec loop that was blocked before the limit', () => {
  const record = buildRecord('BLOCKED', { stateBefore: 'SPEC_DRAFTING', counters: { refinementRounds: 2, specFixRounds: 2, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const state = must(decide(record, obsWith({}, { signals: [{ kind: 'resume' }] }), cfg, NOW), 'set-state');
  assert.deepEqual(state.patch?.counters, { specFixRounds: 0 });
});

test('TC-333 a resolve-conflicts run with a planProblem blocks the part and does not continue the rebase', () => {
  const planProblem = { reason: 'the default branch removed the class that the plan changes', missing: ['PriceService'] };
  const conflict = partRebase(1, ['docs/api.md'], 1);
  const actions = decide(rebasing(1), obsWith({}, { outcomes: [conflict, partUnit(1, 'resolve-conflicts', { ...result, planProblem })] }), cfg, NOW);
  assert.equal(find(actions, 'rebase'), undefined);
  const blocked = must(actions, 'set-part-state');
  assert.equal(blocked.to, 'BLOCKED');
  assert.equal(blocked.stateBefore, 'REBASING');
  assert.match(blocked.reason, /removed the class that the plan changes.*PriceService.*docs\/api\.md/su);
  assert.equal(blocked.handle?.length, 3, 'both outcomes and the state that the rebase came from');
});
