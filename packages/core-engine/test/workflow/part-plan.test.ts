import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Plan } from '@railhand/core-api';
import { decide } from '../../src/workflow/decide.ts';
import { specHashOf } from '../../src/workflow/spec-docs.ts';
import { buildCfg, buildObs, buildSpec, unitDone } from '../builders.ts';
import { find, findAll, kinds, must, NOW } from './helpers.ts';
import { KEY, obsWith, part, partUnit, storyWith, task } from './parts-helpers.ts';

const cfg = buildCfg();

function plan(...tasks: ReturnType<typeof task>[]): Plan {
  return { plan: '# Plan\nDo it', tasks };
}

test('TC-320 a plan that passes the code check goes to the review in a separate run', () => {
  const record = storyWith('PLANNING', [part(1, 'PLANNING', { specHash: 'x' })]);
  const obs = obsWith({}, { outcomes: [partUnit(1, 'write-plan', plan(task('T1')))], rounds: { 'write-plan@1': 1 } });
  const actions = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(actions), ['write-plan-files', 'set-part-state', 'run-unit']);
  const unit = must(actions, 'run-unit');
  assert.equal(unit.promptId, 'review-plan');
  assert.equal(unit.partNumber, 1);
  assert.equal(must(actions, 'set-part-state').to, 'PLAN_REVIEW');
});

test('TC-320 a plan with a HIGH finding of the review gets fix-plan, then it passes with version 2 and PLANNED', () => {
  const planned = plan(task('T1'));
  const record = storyWith('PLANNING', [part(1, 'PLAN_REVIEW')]);
  const high = { findings: [{ id: 'F1', severity: 'HIGH', ruleId: 'PLAN-COVER', quote: 'x', text: 'Missing', fix: 'Add' }], summary: 's' };
  const planObs = { plan: planned.plan, tasks: planned.tasks };
  const review1 = decide(record, obsWith({ 1: { number: 1, plan: planObs } }, { outcomes: [partUnit(1, 'review-plan', high)], rounds: { 'write-plan@1': 1, 'review-plan@1': 1 } }), cfg, NOW);
  assert.deepEqual(kinds(review1), ['set-part-state', 'run-unit']);
  assert.equal(must(review1, 'run-unit').promptId, 'fix-plan');
  assert.equal(must(review1, 'run-unit').partCounter, 'gateRounds');
  const fixed = decide(storyWith('PLANNING', [part(1, 'PLANNING', { counters: { gateRounds: 1, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 } })]), obsWith({}, { outcomes: [partUnit(1, 'fix-plan', planned)], rounds: { 'write-plan@1': 1, 'fix-plan@1': 1, 'review-plan@1': 1 } }), cfg, NOW);
  assert.equal(must(fixed, 'run-unit').promptId, 'review-plan');
  const clean = { findings: [], summary: 's' };
  const passed = decide(storyWith('PLANNING', [part(1, 'PLAN_REVIEW')]), obsWith({ 1: { number: 1, plan: planObs } }, { outcomes: [partUnit(1, 'review-plan', clean, 2)], rounds: { 'write-plan@1': 1, 'fix-plan@1': 1, 'review-plan@1': 2 } }), cfg, NOW);
  assert.deepEqual(kinds(passed), ['set-dependencies', 'attach-plan', 'set-part-state']);
  assert.equal(must(passed, 'attach-plan').version, 2);
  const state = must(passed, 'set-part-state');
  assert.equal(state.to, 'PLANNED');
  assert.equal(state.patch?.planVersion, 2);
  assert.equal(state.patch.counters?.gateRounds, 0);
});

test('TC-319 a plan that fails the code check goes to fix-plan and blocks at the round limit', () => {
  const bad = plan(task('T1', { requirementIds: [], testCaseIds: [] }));
  const outcomes = [partUnit(1, 'write-plan', bad)];
  const first = decide(storyWith('PLANNING', [part(1, 'PLANNING')]), obsWith({}, { outcomes, rounds: { 'write-plan@1': 1 } }), cfg, NOW);
  assert.equal(must(first, 'run-unit').promptId, 'fix-plan');
  assert.match(must(first, 'run-unit').variables?.findings ?? '', /REQ-001/);
  const counters = { gateRounds: 3, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 };
  const stopped = decide(storyWith('PLANNING', [part(1, 'PLANNING', { counters })]), obsWith({}, { outcomes, rounds: { 'write-plan@1': 1 } }), cfg, NOW);
  assert.equal(must(stopped, 'set-part-state').to, 'BLOCKED');
  assert.ok(find(stopped, 'notify'));
});

test('TC-317 a dependency cycle after the review gives a fix-plan round', () => {
  const planObs = { plan: 'p', tasks: [task('T1', { touches: ['a.kt'] })] };
  const record = storyWith('PLANNING', [part(1, 'PLAN_REVIEW'), part(2, 'CODING')]);
  const spec = buildSpec();
  const first = spec.parts[0];
  const second = spec.parts[1];
  assert.ok(first !== undefined && second !== undefined);
  first.dependsOn = [2];
  second.dependsOn = [1];
  const obs = obsWith({ 1: { number: 1, plan: planObs }, 2: { number: 2, plan: { plan: 'p', tasks: [task('T1', { touches: ['a.kt'] })] } } }, { spec, outcomes: [partUnit(1, 'review-plan', { findings: [], summary: 's' })] });
  const actions = decide(record, obs, cfg, NOW);
  assert.equal(must(actions, 'run-unit').promptId, 'fix-plan');
});

test('TC-317 a dependency cycle at the fix round limit blocks the part and not the story', () => {
  const plan1 = { plan: 'p', tasks: [task('T1', { touches: ['a.kt'] })] };
  const counters = { gateRounds: cfg.limits.maxFixRounds, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 };
  const record = storyWith('PLANNING', [part(1, 'PLAN_REVIEW', { counters }), part(2, 'PLANNED', { dependsOn: [1] })]);
  const spec = buildSpec();
  const first = spec.parts[0];
  assert.ok(first !== undefined);
  first.dependsOn = [2];
  const obs = obsWith({ 1: { number: 1, plan: plan1 } }, { spec, outcomes: [partUnit(1, 'review-plan', { findings: [], summary: 's' })] });
  const actions = decide(record, obs, cfg, NOW);
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
  assert.ok(!findAll(actions, 'set-state').some((action) => action.to === 'BLOCKED'));
});

test('TC-315 an approved changed spec: part 2 changed, part 3 removed, part 4 done, part 1 unchanged', () => {
  const spec = buildSpec({
    parts: [1, 2, 4].map((number) => ({ number, title: `Part ${String(number)}`, slug: `part-${String(number)}`, delivers: 'x', content: number === 2 ? 'new text' : `text ${String(number)}`, requirementIds: ['REQ-001'], acceptanceCriteriaIds: [], testCaseIds: [], dependsOn: [] })),
  });
  const hash = (text: string): string => specHashOf({ content: text });
  const record = storyWith('SPEC_REVIEW', [
    part(1, 'CODING', { specHash: hash('text 1') }),
    part(2, 'CODING', { specHash: hash('old text') }),
    part(3, 'PLANNED', { specHash: hash('text 3') }),
    part(4, 'DONE', { specHash: hash('old 4') }),
  ]);
  const obs = buildObs({ spec, review: { decision: 'approved', comments: [] }, outcomes: [partUnit(2, 'implement-part', {}), partUnit(1, 'implement-part', {})] });
  const actions = decide(record, obs, cfg, NOW);
  const upsert = must(actions, 'upsert-subtasks');
  assert.deepEqual(upsert.parts.map((entry) => [entry.number, entry.changed]), [[2, true]]);
  assert.deepEqual(upsert.handle, [obs.outcomes.at(0)?.id]);
  assert.deepEqual(findAll(actions, 'close-subtask').map((action) => action.part), [3]);
  assert.equal(must(actions, 'set-state').to, 'PLANNING');
});

test('TC-315 a part that is new in the approved spec is created and has no changed mark', () => {
  const record = storyWith('SPEC_REVIEW', [part(1, 'PLANNED', { specHash: specHashOf({ content: '# Part 1\nDelivers: endpoint\n' }) })]);
  const obs = buildObs({ spec: buildSpec(), review: { decision: 'approved', comments: [] } });
  const upsert = must(decide(record, obs, cfg, NOW), 'upsert-subtasks');
  assert.deepEqual(upsert.parts.map((entry) => [entry.number, entry.changed]), [[2, undefined]]);
});

test('TC-356 plan review ignores overlapping generatedPaths from observation', () => {
  const spec = buildSpec();
  for (const entry of spec.parts) entry.dependsOn = [];
  const plan1 = { plan: 'p1', tasks: [task('T1', { touches: ['src/discount.js', 'build/lcov.info'] })] };
  const plan2 = { plan: 'p2', tasks: [task('T1', { touches: ['src/vat.js', 'build/lcov.info'] })] };
  const record = storyWith('PLANNING', [part(1, 'PLANNED'), part(2, 'PLAN_REVIEW')]);
  const base = { spec, outcomes: [partUnit(2, 'review-plan', { findings: [], summary: 's' })], rounds: { 'write-plan@2': 1, 'review-plan@2': 1 } };
  const withGen = decide(record, obsWith({ 1: { number: 1, plan: plan1 }, 2: { number: 2, plan: plan2 } }, { ...base, generatedPaths: ['build/'] }), cfg, NOW);
  assert.deepEqual(must(withGen, 'set-dependencies').edges, []);
  assert.deepEqual(findAll(withGen, 'set-part-state').find((action) => action.part === 2)?.patch?.dependsOn, []);
  const withoutGen = decide(record, obsWith({ 1: { number: 1, plan: plan1 }, 2: { number: 2, plan: plan2 } }, base), cfg, NOW);
  assert.deepEqual(must(withoutGen, 'set-dependencies').edges, [{ from: 1, to: 2 }]);
});

test('TC-321 only part 1 starts when the part limit is 1 and part 2 waits for part 1', () => {
  const record = storyWith('PLANNING', [part(1, 'PLANNED'), part(2, 'PLANNED', { dependsOn: [1] })]);
  const actions = decide(record, buildObs(), cfg, NOW);
  assert.deepEqual(findAll(actions, 'create-checkout').map((action) => action.part), [1]);
  assert.equal(must(actions, 'run-unit').promptId, 'implement-part');
  assert.equal(must(actions, 'set-part-state').to, 'CODING');
  const two = buildCfg({ limits: { maxParallelParts: 2 } });
  const both = decide(storyWith('PLANNING', [part(1, 'PLANNED'), part(2, 'PLANNED')]), buildObs(), two, NOW);
  assert.deepEqual(findAll(both, 'create-checkout').map((action) => action.part), [1, 2]);
});

test('TC-321 no part starts while the first plan of another part has not passed', () => {
  const record = buildRecordWithPlanning();
  const actions = decide(record, buildObs(), cfg, NOW);
  assert.equal(find(actions, 'create-checkout'), undefined);
  assert.equal(must(actions, 'run-unit').promptId, 'write-plan');
  assert.equal(must(actions, 'run-unit').partNumber, 2);
});

function buildRecordWithPlanning() {
  const record = storyWith('PLANNING', [part(1, 'PLANNED'), part(2, 'PLANNING')]);
  record.handled.commentIds = record.handled.commentIds.filter((id) => !id.includes('plan-passed-02'));
  return record;
}

test('TC-321 a blocking part that is not done keeps the later part waiting', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'HUMAN_REVIEW'), part(2, 'PLANNED', { dependsOn: [1] })]);
  const actions = decide(record, buildObs(), cfg, NOW);
  assert.equal(find(actions, 'create-checkout'), undefined);
  assert.equal(find(actions, 'run-unit'), undefined);
});

test('TC-320 an outcome of the story itself is not used by a part', () => {
  const record = storyWith('PLANNING', [part(1, 'PLANNING')]);
  const obs = obsWith({}, { outcomes: [unitDone('write-plan', {})] });
  assert.deepEqual(decide(record, obs, cfg, NOW), [{ kind: 'run-unit', storyKey: KEY, promptId: 'write-plan', round: 1, partNumber: 1, partKey: 1 }]);
});
