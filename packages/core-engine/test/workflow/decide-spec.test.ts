import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { KEY, buildCfg, buildObs, buildPartRecord, buildSpec, gate1, gatesDone, question, readyRecord, stepFailed, unitDone } from '../builders.ts';
import { NOW, find, findAll, kinds, must } from './helpers.ts';

const cfg = buildCfg();
const FINDING = { id: 'F-1', severity: 'HIGH' as const, ruleId: 'SPEC-1', quote: 'fast', text: 'Vague word', fix: 'Use a number' };

function drafting(fixRounds = 0) {
  return readyRecord('SPEC_DRAFTING', { counters: { refinementRounds: 0, specFixRounds: fixRounds, adviceCalls: 0, restarts: {}, transientRetries: {} } });
}

test('TC-312 SPEC_DRAFTING without a result starts write-spec, and a result starts Gate 1', () => {
  const start = decide(drafting(), buildObs({ rounds: {} }), cfg, NOW);
  assert.deepEqual(kinds(start), ['run-unit']);
  assert.equal(find(start, 'run-unit')?.promptId, 'write-spec');
  assert.equal(find(start, 'run-unit')?.round, 1);
  const written = unitDone('write-spec', buildSpec());
  const actions = decide(drafting(), buildObs({ outcomes: [written], decisionsText: '## DEC-001\nx' }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['write-spec-files', 'run-gates']);
  const gates = must(actions, 'run-gates');
  assert.equal(gates.gate, 1);
  assert.equal(gates.round, 1);
  assert.equal(gates.spec.parts.length, 2);
  assert.equal(gates.spec.parts[0]?.slug, 'add-endpoint');
  assert.match(gates.spec.clarifications ?? '', /DEC-001/);
});

test('TC-312 Gate 1 failures give fix-spec rounds 1 to 3 and then BLOCKED', () => {
  const written = unitDone('write-spec', buildSpec());
  const failed = gatesDone([gate1('FAILED', [FINDING])]);
  for (const done of [0, 1, 2]) {
    const rounds = { 'fix-spec': done };
    const outcomes = done === 0 ? [written, failed] : [written, unitDone('fix-spec', buildSpec(), done), failed];
    const actions = decide(drafting(done), buildObs({ outcomes, rounds }), cfg, NOW);
    const fix = must(actions, 'run-unit');
    assert.equal(fix.promptId, 'fix-spec');
    assert.equal(fix.round, done + 1);
    assert.equal(fix.increments, 'specFixRounds');
    assert.match(fix.variables?.findings ?? '', /SPEC-1/);
    assert.match(fix.variables?.spec ?? '', /Part 1/);
  }
  const outcomes = [written, unitDone('fix-spec', buildSpec(), 3), failed];
  const blocked = decide(drafting(3), buildObs({ outcomes, rounds: { 'fix-spec': 3 } }), cfg, NOW);
  assert.equal(find(blocked, 'set-state')?.to, 'BLOCKED');
  assert.equal(find(blocked, 'run-unit'), undefined);
});

test('TC-312 a fix result goes to Gate 1 again with a new round', () => {
  const outcomes = [unitDone('write-spec', buildSpec()), gatesDone([gate1('FAILED', [FINDING])]), unitDone('fix-spec', buildSpec(), 1)];
  const actions = decide(drafting(1), buildObs({ outcomes, rounds: { 'fix-spec': 1, 'gate-1': 1 } }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['write-spec-files', 'run-gates']);
  assert.equal(find(actions, 'run-gates')?.round, 2);
});

test('TC-312 Gate 1 passed publishes the spec and moves to SPEC_REVIEW with a notification', () => {
  const outcomes = [unitDone('write-spec', buildSpec()), gatesDone([gate1('PASSED')])];
  const actions = decide(drafting(2), buildObs({ outcomes, rounds: { 'gate-1': 1 } }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['publish-spec', 'notify', 'set-state']);
  assert.equal(find(actions, 'publish-spec')?.patch?.counters?.specFixRounds, 0);
  assert.equal(find(actions, 'notify')?.notification.kind, 'spec-review');
  assert.deepEqual(find(actions, 'notify')?.notification.recipients.map((user) => user.id), ['rep', 'asg']);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'SPEC_REVIEW');
  assert.deepEqual(state.handle?.length, 2);
});

test('TC-312 questions in the spec result go to a question round that returns to SPEC_DRAFTING', () => {
  const outcome = unitDone('write-spec', buildSpec({ questions: [question('Q-1')] }));
  const actions = decide(drafting(), buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['post-questions', 'schedule', 'notify', 'set-state']);
  assert.equal(find(actions, 'set-state')?.stateBefore, 'SPEC_DRAFTING');
});

test('TC-312 a gate with the status ERROR or a failed spec unit waits for the Team Lead', () => {
  const error = stepFailed('gate-1', 1, 'gates');
  assert.deepEqual(decide(drafting(), buildObs({ outcomes: [unitDone('write-spec', buildSpec()), error] }), cfg, NOW), []);
});

test('TC-313 SPEC_REVIEW does nothing for new comments alone', () => {
  const review = { decision: 'pending' as const, comments: [{ id: 'c1', text: 'Maybe change this' }] };
  assert.deepEqual(decide(readyRecord('SPEC_REVIEW'), buildObs({ review, spec: buildSpec() }), cfg, NOW), []);
  assert.deepEqual(decide(readyRecord('SPEC_REVIEW'), buildObs(), cfg, NOW), []);
});

test('TC-313 changes-requested runs fix-spec with the comments and stays in the review loop', () => {
  const review = { decision: 'changes-requested' as const, comments: [{ id: 'c1', file: '01-add-endpoint.md', text: 'Name the status code' }] };
  const actions = decide(readyRecord('SPEC_REVIEW'), buildObs({ review, spec: buildSpec() }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['run-unit']);
  const fix = must(actions, 'run-unit');
  assert.equal(fix.promptId, 'fix-spec');
  assert.match(fix.variables?.findings ?? '', /Name the status code/);
  assert.match(fix.variables?.findings ?? '', /01-add-endpoint\.md/);
});

test('TC-313 after the fix and Gate 1 the spec is published again and a new review starts', () => {
  const outcomes = [unitDone('fix-spec', buildSpec(), 1), gatesDone([gate1('PASSED')])];
  const review = { decision: 'changes-requested' as const, comments: [{ id: 'c1', text: 'Name the status code' }] };
  const actions = decide(readyRecord('SPEC_REVIEW'), buildObs({ outcomes, review, rounds: { 'gate-1': 1, 'fix-spec': 1 } }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['publish-spec', 'start-new-review', 'notify', 'update-record']);
  assert.equal(findAll(actions, 'update-record')[0]?.handle?.length, 2);
});

test('TC-313 an approved spec creates the sub-tasks and sets the parts to planning', () => {
  const review = { decision: 'approved' as const, comments: [] };
  const actions = decide(readyRecord('SPEC_REVIEW'), buildObs({ review, spec: buildSpec() }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['upsert-subtasks', 'set-state']);
  const upsert = must(actions, 'upsert-subtasks');
  assert.equal(upsert.parts.length, 2);
  assert.deepEqual(upsert.parts.map((part) => part.title), ['[AI] 01 Add endpoint', '[AI] 02 Add docs']);
  assert.deepEqual(upsert.parts.map((part) => part.dependsOn), [[], [1]]);
  assert.deepEqual(upsert.parts.map((part) => part.specHash.length), [64, 64]);
  assert.equal(find(actions, 'set-state')?.to, 'PLANNING');
  assert.equal(upsert.idempotencyKey, `railhand:${KEY}:subtasks-1`);
});

test('TC-313 an approved story without a saved spec waits and a spec without parts blocks', () => {
  const review = { decision: 'approved' as const, comments: [] };
  assert.deepEqual(decide(readyRecord('SPEC_REVIEW'), buildObs({ review }), cfg, NOW), []);
  const empty = decide(readyRecord('SPEC_REVIEW'), buildObs({ review, spec: buildSpec({ parts: [] }) }), cfg, NOW);
  assert.equal(find(empty, 'set-state')?.to, 'BLOCKED');
});

test('decide gives no action in the final states and in the states that belong to later tasks', () => {
  for (const state of ['BLOCKED', 'CANCELLED', 'DONE', 'PLANNING', 'IMPLEMENTING', 'HUMAN_REVIEW', 'REVIEWED'] as const) {
    assert.deepEqual(decide(readyRecord(state), buildObs(), cfg, NOW), [], state);
  }
});

test('decide logs a result that does not fit its schema and starts nothing', () => {
  const bad = unitDone('analyze-requirements', { nonsense: true });
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [bad] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['log']);
  const badSpec = decide(drafting(), buildObs({ outcomes: [unitDone('write-spec', { nonsense: true })] }), cfg, NOW);
  assert.deepEqual(kinds(badSpec), ['log']);
});

test('a bug story uses the sections of a bug in Gate 1', () => {
  const record = readyRecord('SPEC_DRAFTING', { kind: 'bug' });
  const actions = decide(record, buildObs({ outcomes: [unitDone('write-spec', buildSpec())] }), cfg, NOW);
  assert.deepEqual(find(actions, 'run-gates')?.sections, ['Symptom', 'Root Cause', 'Fix', 'Verification']);
});

test('TC-466 an approved spec with two parts of one number blocks the story and changes no sub-task', () => {
  const review = { decision: 'approved' as const, comments: [] };
  const spec = buildSpec();
  const twice = buildSpec({ parts: spec.parts.map((part) => ({ ...part, number: 1 })) });
  // The second record already has two sub-tasks, so a changed spec could also update or close one of them.
  const parts = [buildPartRecord({ number: 1, state: 'PLANNED' }), buildPartRecord({ number: 2, state: 'PLANNED' })];
  for (const record of [readyRecord('SPEC_REVIEW'), readyRecord('SPEC_REVIEW', { parts })]) {
    const actions = decide(record, buildObs({ review, spec: twice }), cfg, NOW);
    assert.deepEqual(kinds(actions), ['notify', 'set-state']);
    const state = must(actions, 'set-state');
    assert.equal(state.to, 'BLOCKED');
    assert.equal(state.stateBefore, 'SPEC_REVIEW');
    assert.match(state.reason, /number 1\b/);
    assert.match(state.reason, /spec\/spec\.json/);
  }
});
