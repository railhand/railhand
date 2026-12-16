import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanTask, SpecPart } from '@railhand/core-api';
import { buildDependencies } from '../../src/workflow/dependencies.ts';
import type { PlanTasks } from '../../src/workflow/dependencies.ts';
import { buildPartRecord } from '../builders.ts';

function specPart(number: number, dependsOn: number[] = []): SpecPart {
  return { number, title: `Part ${String(number)}`, slug: `part-${String(number)}`, delivers: 'x', content: 'x', requirementIds: [], acceptanceCriteriaIds: [], testCaseIds: [], dependsOn };
}

function plan(part: number, ...touches: string[]): PlanTasks {
  const task: PlanTask = { id: 'T1', title: 't', requirementIds: [], testCaseIds: [], touches, dependsOn: [] };
  return { part, tasks: [task] };
}

test('TC-316 plans that touch the same file give an edge from the lower part to the higher part', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNED' }), buildPartRecord({ number: 2, state: 'PLAN_REVIEW' })];
  const result = buildDependencies([specPart(1), specPart(2)], [plan(1, 'pom.xml', 'a.kt'), plan(2, 'pom.xml')], parts);
  assert.deepEqual(result.edges, [{ from: 1, to: 2 }]);
  assert.equal(result.cycle, undefined);
});

test('TC-316 a folder entry and a glob entry overlap with a file below them', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNED' }), buildPartRecord({ number: 2, state: 'PLANNED' }), buildPartRecord({ number: 3, state: 'PLANNED' })];
  const result = buildDependencies([specPart(1), specPart(2), specPart(3)], [plan(1, 'src/api/'), plan(2, 'src/api/Handler.kt'), plan(3, 'docs/readme.md')], parts);
  assert.deepEqual(result.edges, [{ from: 1, to: 2 }]);
  const glob = buildDependencies([specPart(1), specPart(2)], [plan(1, 'src/**/*.kt'), plan(2, 'src/a/B.kt')], parts.slice(0, 2));
  assert.deepEqual(glob.edges, [{ from: 1, to: 2 }]);
});

test('TC-317 a new plan that touches a file of a part past PLANNED depends on that part', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNING' }), buildPartRecord({ number: 2, state: 'CODING' })];
  const result = buildDependencies([specPart(1), specPart(2)], [plan(1, 'src/App.kt'), plan(2, 'src/App.kt')], parts);
  assert.deepEqual(result.edges, [{ from: 2, to: 1 }]);
});

test('TC-317 two parts that are both past PLANNED get no new edge', () => {
  const parts = [buildPartRecord({ number: 1, state: 'CODING' }), buildPartRecord({ number: 2, state: 'BLOCKED', stateBefore: 'GATES' })];
  const result = buildDependencies([specPart(1), specPart(2)], [plan(1, 'a'), plan(2, 'a')], parts);
  assert.deepEqual(result.edges, []);
});

test('TC-318 an edge that a person created stays and the spec edges are added', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNED' }), buildPartRecord({ number: 2, state: 'PLANNED', dependsOn: [3] }), buildPartRecord({ number: 3, state: 'PLANNED' })];
  const result = buildDependencies([specPart(1), specPart(2), specPart(3, [1])], [plan(1, 'a'), plan(2, 'b'), plan(3, 'c')], parts);
  assert.deepEqual(result.edges, [{ from: 1, to: 3 }, { from: 3, to: 2 }]);
});

test('TC-318 an overlap does not add an edge against an existing edge of the other direction', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNED', dependsOn: [2] }), buildPartRecord({ number: 2, state: 'PLANNED' })];
  const result = buildDependencies([specPart(1), specPart(2)], [plan(1, 'a'), plan(2, 'a')], parts);
  assert.deepEqual(result.edges, [{ from: 2, to: 1 }]);
  assert.equal(result.cycle, undefined);
});

test('TC-317 a cycle between the spec edges and the overlap edges is reported', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNING' }), buildPartRecord({ number: 2, state: 'CODING' })];
  const result = buildDependencies([specPart(1, [2]), specPart(2, [1])], [plan(1, 'a'), plan(2, 'b')], parts);
  assert.deepEqual(result.cycle?.slice().sort(), [1, 2]);
});

test('TC-356 buildDependencies ignores generatedPaths when checking file overlaps', () => {
  const parts = [buildPartRecord({ number: 1, state: 'PLANNED' }), buildPartRecord({ number: 2, state: 'PLAN_REVIEW' })];
  const ignored = buildDependencies(
    [specPart(1), specPart(2)],
    [plan(1, 'src/discount.js', 'build/lcov.info', 'build/jacoco.xml', 'dist/out.js'), plan(2, 'src/vat.js', 'build/lcov.info', 'build/jacoco.xml', 'dist/out.js')],
    parts,
    ['build/', 'dist'],
  );
  assert.deepEqual(ignored.edges, []);
  const tracked = buildDependencies(
    [specPart(1), specPart(2)],
    [plan(1, 'pom.xml', 'build/lcov.info'), plan(2, 'pom.xml', 'build/lcov.info')],
    parts,
    ['build/'],
  );
  assert.deepEqual(tracked.edges, [{ from: 1, to: 2 }]);
});
