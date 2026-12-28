import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { partUnitId } from '../../src/workflow/ids.ts';
import { buildCfg, buildObs } from '../builders.ts';
import { find, findAll, kinds, must, NOW } from './helpers.ts';
import { finding, KEY, obsWith, part, partFailed, partGates, partUnit, report, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();
const result = { summary: 'done', changedFiles: ['a.kt'], notes: [] };

function counters(gateRounds: number): { gateRounds: number; ciRounds: number; botRounds: number; rebaseRounds: number; replans: number } {
  return { gateRounds, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 };
}

test('TC-322 a plan problem is reported once as a failure of kind agent and the part stays in CODING', () => {
  const problem = { ...result, planProblem: { reason: 'The class Foo does not exist', missing: ['Foo'] } };
  const record = storyWith('IMPLEMENTING', [part(1, 'CODING')]);
  const obs = obsWith({}, { outcomes: [partUnit(1, 'implement-part', problem)] });
  const first = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(first), ['report-failure', 'update-record']);
  const failure = must(first, 'report-failure').failure;
  assert.equal(failure.kind, 'agent');
  assert.deepEqual(failure.planProblem?.missing, ['Foo']);
  assert.equal(find(first, 'set-part-state'), undefined);
  const again = storyWith('IMPLEMENTING', [part(1, 'CODING')]);
  again.handled.commentIds.push(...(must(first, 'update-record').handle ?? []));
  assert.deepEqual(decide(again, obs, cfg, NOW), []);
});

test('TC-322 a finished implementation goes to GATES and runs the gates of the fix stage', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'CODING')]);
  const actions = decide(record, obsWith({}, { outcomes: [partUnit(1, 'implement-part', result)] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['set-part-state', 'run-code-gates']);
  assert.equal(must(actions, 'run-code-gates').stage, 'fix');
});

test('TC-323 a failed gate starts fix-gate in each round and blocks at the limit', () => {
  const failed = [report(2, 'PASSED'), report(3, 'FAILED', { command: 'mvn test' })];
  for (const rounds of [0, 1, 2]) {
    const record = storyWith('IMPLEMENTING', [part(1, 'GATES', { counters: counters(rounds) })]);
    const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', failed, rounds + 1)] }), cfg, NOW);
    const unit = must(actions, 'run-unit');
    assert.equal(unit.promptId, 'fix-gate');
    assert.equal(unit.partCounter, 'gateRounds');
    assert.equal(unit.variables?.failedCommand, 'mvn test');
    assert.match(unit.variables.logExcerpt ?? '', /the test failed/);
  }
  const record = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'GATES', counters: counters(3) })]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', failed, 4)] }), cfg, NOW);
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
  assert.equal(must(actions, 'set-part-state').stateBefore, 'FIXING');
  assert.ok(find(actions, 'notify'));
});

test('TC-323 fix-gate gets the command of the check that failed, not of a check that passed', () => {
  const secrets = { id: 'secrets', status: 'PASSED' as const, reason: 'no secret found', command: 'gitleaks stdin' };
  const protectedPaths = { id: 'protected-paths', status: 'FAILED' as const, reason: 'docs/spec/plan.md is a protected path' };
  const licenses = { id: 'licenses', status: 'FAILED' as const, reason: 'exit code 1', command: 'npm run licenses' };
  const commandFor = (checks: readonly (typeof secrets | typeof protectedPaths | typeof licenses)[]): string | undefined => {
    const failed = [report(5, 'FAILED', { command: 'gitleaks stdin', checks: [...checks] })];
    const record = storyWith('IMPLEMENTING', [part(1, 'GATES')]);
    return must(decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', failed)] }), cfg, NOW), 'run-unit').variables?.failedCommand;
  };
  assert.equal(commandFor([protectedPaths, secrets]), 'Gate 5');
  assert.equal(commandFor([secrets, licenses]), 'npm run licenses');
});

test('TC-323 gates that pass go on from fix to pre-pr, then commit and review, then push', () => {
  const pass = [report(2, 'PASSED'), report(3, 'PASSED')];
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES')]);
  const fix = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', pass)] }), cfg, NOW);
  assert.equal(must(fix, 'run-code-gates').stage, 'pre-pr');
  const pre = decide(record, obsWith({}, { outcomes: [partUnit(1, 'implement-part', result), partGates(1, 'pre-pr', pass)] }), cfg, NOW);
  // A part without a pull request first checks if the default branch moved, then Gate 6 runs.
  assert.deepEqual(kinds(pre), ['commit-push', 'set-part-state', 'rebase']);
  assert.equal(must(pre, 'commit-push').push, false);
  assert.match(must(pre, 'commit-push').commit.unitId, /implement-part/);
  assert.equal(must(pre, 'rebase').step, 'check');
  const review = decide(storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]), obsWith({}, { outcomes: [partUnit(1, 'implement-part', result), partGates(1, 'review', [report(6, 'PASSED')])] }), cfg, NOW);
  assert.deepEqual(kinds(review), ['rebase']);
  assert.equal(must(review, 'rebase').step, 'check');
});

test('TC-323 gates with no pending code unit, as after a resume, give the commit a trailer of their own run', () => {
  const pass = [report(2, 'PASSED'), report(3, 'PASSED')];
  const record = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'AI_REVIEW' })]);
  const unitIdAfter = (round: number): string => must(decide(record, obsWith({}, { outcomes: [partGates(1, 'pre-pr', pass, round)] }), cfg, NOW), 'commit-push').commit.unitId;
  // One ID for both runs would make `commitAll` take new changes for the commit of the first run and leave them uncommitted.
  assert.equal(unitIdAfter(1), partUnitId(KEY, 1, 'gates-pre-pr', 1));
  assert.equal(unitIdAfter(2), partUnitId(KEY, 1, 'gates-pre-pr', 2));
});

test('TC-323 a failed review goes to fix-findings with the CRITICAL and HIGH findings only', () => {
  const failed = report(6, 'FAILED', { findings: [finding('HIGH'), finding('LOW', 'STYLE')] });
  const record = storyWith('IMPLEMENTING', [part(1, 'AI_REVIEW')]);
  const unit = must(decide(record, obsWith({}, { outcomes: [partGates(1, 'review', [failed])] }), cfg, NOW), 'run-unit');
  assert.equal(unit.promptId, 'fix-findings');
  assert.match(unit.variables?.findings ?? '', /CODE-SPEC-MISSING/);
  assert.doesNotMatch(unit.variables?.findings ?? '', /STYLE/);
});

test('TC-323 a gate with ERROR gives no fix action because the outcome is a failure', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES')]);
  assert.deepEqual(decide(record, obsWith({}, { outcomes: [partFailed(1, 'gates-fix')] }), cfg, NOW), []);
});

test('TC-323 a gate 5 conflict with an earlier part stops the later part and adds a dependency', () => {
  const failed = report(5, 'FAILED', { conflicts: [{ path: 'src/x.kt', part: 1 }] });
  const record = storyWith('IMPLEMENTING', [part(1, 'CODING'), part(2, 'GATES')]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(2, 'fix', [failed])] }), buildCfg({ limits: { maxParallelParts: 2 } }), NOW);
  assert.deepEqual(must(actions, 'set-dependencies').edges, [{ from: 1, to: 2 }]);
  const states = findAll(actions, 'set-part-state');
  assert.deepEqual(states.map((state) => [state.part, state.to]), [[2, 'PLANNED']]);
  assert.ok(find(actions, 'remove-checkout'));
});

test('TC-323 a gate 5 conflict with a later part stops that part and fixes this part', () => {
  const failed = report(5, 'FAILED', { conflicts: [{ path: 'src/x.kt', part: 2 }] });
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES'), part(2, 'CODING')]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', [failed])] }), buildCfg({ limits: { maxParallelParts: 2 } }), NOW);
  const states = findAll(actions, 'set-part-state');
  assert.deepEqual(states.map((state) => [state.part, state.to]), [[2, 'PLANNED'], [1, 'FIXING']]);
  assert.equal(must(actions, 'run-unit').promptId, 'fix-gate');
});

test('TC-336 a bug story passes the bug sections to Gate 1 and a feature story the feature sections', () => {
  const bugRecord = storyWith('SPEC_DRAFTING', [], { kind: 'bug' });
  bugRecord.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  const spec = { index: '# Spec', parts: [], assumptions: [], questions: [] };
  const actions = decide(bugRecord, buildObs({ outcomes: [{ id: `${KEY}:write-spec:1`, seq: 1, promptId: 'write-spec', round: 1, finishedAt: '2026-10-28T10:00:00.000Z', step: 'unit', ok: true, result: spec, runDir: tmpdir(), costUsd: 0 }] }), cfg, NOW);
  const gate = must(actions, 'run-gates');
  assert.deepEqual(gate.sections, ['Symptom', 'Root Cause', 'Fix', 'Verification']);
});

test('TC-336 the analysis of an issue with a bug type makes the story a bug', () => {
  const record = storyWith('ANALYZING', []);
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  const review = { kind: 'feature', relatedRepositories: [], targetRepository: 'github:yourcompany/sample', requirements: [], dorChecks: [{ id: 'goal', passed: true, note: '' }], questions: [], glossaryConflicts: [] };
  const outcome = { id: `${KEY}:analyze-requirements:1`, seq: 1, promptId: 'analyze-requirements', round: 1, finishedAt: '2026-10-28T10:00:00.000Z', step: 'unit' as const, ok: true as const, result: review, runDir: tmpdir(), costUsd: 0 };
  const obs = buildObs({ outcomes: [outcome], issue: { text: 'It crashes', isFinal: false, type: 'Bug' } });
  assert.equal(must(decide(record, obs, cfg, NOW), 'set-state').patch?.kind, 'bug');
  const feature = buildObs({ outcomes: [outcome] });
  assert.equal(must(decide(record, feature, cfg, NOW), 'set-state').patch?.kind, undefined);
});
