import type { Finding, PlanTask } from '@railhand/core-api';
import { repeated } from '../gates/repeated.ts';

/** The facts of the spec part that the plan must cover. */
export interface PlanTarget {
  number: number;
  requirementIds: readonly string[];
  /** The test case IDs that the part needs. */
  testCaseIds: readonly string[];
}

function high(ruleId: string, id: string, quote: string, text: string, fix: string): Finding {
  return { id, severity: 'HIGH', ruleId, quote, text, fix };
}

function missingIds(needed: readonly string[], tasks: readonly PlanTask[], pick: (task: PlanTask) => readonly string[]): string[] {
  const have = new Set(tasks.flatMap(pick));
  return needed.filter((id) => !have.has(id));
}

/** The first cycle of the task graph as a list of task IDs, or `undefined`. */
function findCycle(tasks: readonly PlanTask[]): string[] | undefined {
  const next = new Map(tasks.map((task) => [task.id, task.dependsOn.filter((id) => tasks.some((other) => other.id === id))]));
  const state = new Map<string, 'open' | 'done'>();
  const path: string[] = [];
  const visit = (id: string): string[] | undefined => {
    if (state.get(id) === 'done') return undefined;
    if (state.get(id) === 'open') return path.slice(path.indexOf(id));
    state.set(id, 'open');
    path.push(id);
    for (const other of next.get(id) ?? []) {
      const found = visit(other);
      if (found !== undefined) return found;
    }
    path.pop();
    state.set(id, 'done');
    return undefined;
  };
  for (const task of tasks) {
    const found = visit(task.id);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The code check of a plan (AC-309.2, AC-309.42). It passes only when each requirement ID and each required test case ID of
 * the part is in a task, each task has its own ID and the task graph has no cycle. A dependency on an unknown task is a
 * finding too. Each finding is `HIGH`.
 */
export function checkPlan(part: PlanTarget, tasks: readonly PlanTask[]): Finding[] {
  const findings: Finding[] = [];
  for (const id of missingIds(part.requirementIds, tasks, (task) => task.requirementIds)) {
    findings.push(high('PLAN-COVER', `PLAN-COVER-${id}`, id, `Requirement ${id} of part ${String(part.number)} is in no task.`, `Add ${id} to the requirementIds of the task that implements it.`));
  }
  for (const id of missingIds(part.testCaseIds, tasks, (task) => task.testCaseIds)) {
    findings.push(high('PLAN-COVER', `PLAN-COVER-${id}`, id, `Test case ${id} of part ${String(part.number)} is in no task.`, `Add ${id} to the testCaseIds of the task that writes the test.`));
  }
  // The graph checks below take a task by its ID. A second task with the same ID would hide the dependencies of the first.
  for (const id of repeated(tasks.map((task) => task.id))) {
    findings.push(high('PLAN-ID', `PLAN-ID-${id}`, id, `More than one task has the ID ${id}.`, 'Give each task its own ID and check every dependsOn that names this ID.'));
  }
  const known = new Set(tasks.map((task) => task.id));
  for (const task of tasks) {
    for (const id of task.dependsOn.filter((other) => !known.has(other))) {
      findings.push(high('PLAN-GRAPH', `PLAN-GRAPH-${task.id}-${id}`, id, `Task ${task.id} depends on the unknown task ${id}.`, 'Use only IDs of tasks in the list.'));
    }
  }
  const cycle = findCycle(tasks);
  if (cycle !== undefined) {
    const text = `The tasks ${cycle.join(', ')} depend on each other in a cycle.`;
    findings.push(high('PLAN-CYCLE', `PLAN-CYCLE-${cycle.join('-')}`, cycle.join(' -> '), text, 'Remove one dependency so that the tasks can run in an order.'));
  }
  return findings;
}
