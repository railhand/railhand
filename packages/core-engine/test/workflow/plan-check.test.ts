import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlanTask } from '@railhand/core-api';
import { checkPlan } from '../../src/workflow/plan-check.ts';

function task(id: string, patch: Partial<PlanTask> = {}): PlanTask {
  return { id, title: id, requirementIds: [], testCaseIds: [], touches: [], dependsOn: [], ...patch };
}

const PART = { number: 1, requirementIds: ['REQ-001', 'REQ-003'], testCaseIds: ['TC-001'] };

test('TC-319 a cycle and a requirement that is in no task give two HIGH findings', () => {
  const tasks = [task('T1', { requirementIds: ['REQ-001'], testCaseIds: ['TC-001'], dependsOn: ['T2'] }), task('T2', { dependsOn: ['T1'] })];
  const findings = checkPlan(PART, tasks);
  assert.equal(findings.length, 2);
  assert.ok(findings.every((finding) => finding.severity === 'HIGH'));
  assert.deepEqual(findings.map((finding) => finding.ruleId).sort(), ['PLAN-COVER', 'PLAN-CYCLE']);
  assert.ok(findings.some((finding) => finding.text.includes('REQ-003')));
});

test('TC-319 a plan that covers every ID and has no cycle has no finding', () => {
  const tasks = [task('T1', { requirementIds: ['REQ-001', 'REQ-003'], testCaseIds: ['TC-001'] }), task('T2', { dependsOn: ['T1'] })];
  assert.deepEqual(checkPlan(PART, tasks), []);
});

test('TC-319 a missing test case ID and an unknown dependency are findings', () => {
  const tasks = [task('T1', { requirementIds: ['REQ-001', 'REQ-003'], dependsOn: ['T9'] })];
  const findings = checkPlan(PART, tasks);
  assert.deepEqual(findings.map((finding) => finding.ruleId).sort(), ['PLAN-COVER', 'PLAN-GRAPH']);
});

test('TC-467 two tasks with one ID give a HIGH finding, also when the second one hides a cycle', () => {
  // The dependency of the first T1 makes a cycle with T2. A list that is keyed by the ID would keep only the second T1.
  const tasks = [
    task('T1', { requirementIds: ['REQ-001', 'REQ-003'], testCaseIds: ['TC-001'], dependsOn: ['T2'] }),
    task('T2', { dependsOn: ['T1'] }),
    task('T1'),
  ];
  const findings = checkPlan(PART, tasks);
  assert.deepEqual(findings.map((finding) => finding.ruleId), ['PLAN-ID']);
  assert.equal(findings[0]?.severity, 'HIGH');
  assert.match(findings[0].text, /T1/);
});
