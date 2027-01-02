import { FindingsSchema, PlanSchema } from '@railhand/core-api';
import type { Finding, Plan } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { buildDependencies } from './dependencies.ts';
import type { PlanTasks } from './dependencies.ts';
import { partMarker, planPassedMarker } from './ids.ts';
import { blockPartAtRoundLimit, lastOf, partUnit, pendingPartIds, setPart } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';
import { isActivePart } from './part-state.ts';
import { checkPlan } from './plan-check.ts';
import { findingsText } from './spec-docs.ts';
import { blocking } from './step-helpers.ts';
import type { Outcome, UnitDone } from './types.ts';

const WRITE = 'write-plan';
const FIX = 'fix-plan';
const REVIEW = 'review-plan';

/** The version of the plan: the number of plan results so far, used or not. A fix gives the next version (AC-309.4). */
export function planVersionOf(pc: PartContext): number {
  const n = pc.part.number;
  return (pc.obs.rounds[`${WRITE}@${String(n)}`] ?? 0) + (pc.obs.rounds[`${FIX}@${String(n)}`] ?? 0);
}

function planTasksOf(pc: PartContext): PlanTasks[] {
  const plans: PlanTasks[] = [];
  for (const part of pc.record.parts) {
    const tasks = pc.obs.parts?.[part.number]?.plan?.tasks;
    if (tasks !== undefined && isActivePart(part)) plans.push({ part: part.number, tasks });
  }
  return plans;
}

/** Another plan fix round, or `BLOCKED` at the limit of `limits.maxFixRounds`. The counter of the gate loop counts the plan fixes while the part plans. */
function fixPlan(pc: PartContext, plan: Plan, findings: readonly Finding[], why: string): Action[] {
  if (pc.part.counters.gateRounds >= pc.cfg.limits.maxFixRounds) return blockPartAtRoundLimit(pc, pc.part.counters.gateRounds, `The plan of part ${String(pc.part.number)} still has problems after ${String(pc.part.counters.gateRounds)} fix rounds: ${why}`);
  const variables = { plan: plan.plan, tasks: JSON.stringify(plan.tasks, null, 2), findings: findingsText(findings) };
  const start = pc.part.state === 'PLANNING' ? [] : [setPart(pc, 'PLANNING', 'the plan needs a fix')];
  return [...start, partUnit(pc, FIX, { variables, partCounter: 'gateRounds' })];
}

/** A plan result: write the files, check the plan by code, then start the review (AC-309.1 to AC-309.3). */
function afterPlanResult(pc: PartContext, outcome: UnitDone): Action[] {
  const parsed = PlanSchema.safeParse(outcome.result);
  if (!parsed.success) return [{ kind: 'log', storyKey: pc.record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const plan = parsed.data;
  const write: Action = { kind: 'write-plan-files', storyKey: pc.record.key, part: pc.part.number, plan };
  if (pc.specPart === undefined) return [write];
  const findings = checkPlan(pc.specPart, plan.tasks);
  if (findings.length > 0) return [write, ...fixPlan(pc, plan, findings, findings.map((finding) => finding.text).join(' '))];
  const start = pc.part.state === 'PLAN_REVIEW' ? [] : [setPart(pc, 'PLAN_REVIEW', 'plan written')];
  const variables = { plan: plan.plan, tasks: JSON.stringify(plan.tasks, null, 2), specPart: pc.specPart.content };
  return [write, ...start, partUnit(pc, REVIEW, { variables })];
}

/** The plan passed the review. Build the dependencies, then attach the files and set `PLANNED` (AC-309.4, FR-308). */
function passed(pc: PartContext, plan: Plan): Action[] {
  const { record, part, obs } = pc;
  const plans = planTasksOf(pc).filter((entry) => entry.part !== part.number);
  plans.push({ part: part.number, tasks: plan.tasks });
  const graph = buildDependencies(obs.spec?.parts ?? [], plans, record.parts, obs.generatedPaths);
  if (graph.cycle !== undefined) {
    const text = `The parts ${graph.cycle.join(', ')} depend on each other in a cycle.`;
    const finding: Finding = { id: 'PLAN-CYCLE-PARTS', severity: 'HIGH', ruleId: 'PLAN-CYCLE', quote: graph.cycle.join(' -> '), text, fix: 'Change the files in touches so that the parts do not wait for each other.' };
    return fixPlan(pc, plan, [finding], text);
  }
  const version = planVersionOf(pc);
  const key = partMarker(record.key, 'plan', part.number, version);
  const mine = graph.edges.filter((edge) => edge.to === part.number).map((edge) => edge.from);
  // A planned part that gets a new link could start to code too early, so it stops when the link is not saved (AC-702.10).
  const waiting = graph.edges.map((edge) => edge.to).filter((to) => to !== part.number && record.parts.some((other) => other.number === to && other.state === 'PLANNED'));
  return [
    { kind: 'set-dependencies', storyKey: record.key, edges: graph.edges, alsoStops: [...new Set(waiting)], idempotencyKey: `${key}:deps` },
    { kind: 'attach-plan', storyKey: record.key, part: part.number, version, idempotencyKey: `${key}:attach` },
    setPart(pc, 'PLANNED', 'plan passed', { handle: [...pendingPartIds(pc), planPassedMarker(record.key, part.number)], patch: { counters: { gateRounds: 0 }, planVersion: version, dependsOn: [...new Set([...part.dependsOn, ...mine])].sort((a, b) => a - b) } }),
  ];
}

function afterReview(pc: PartContext, outcome: UnitDone): Action[] {
  const parsed = FindingsSchema.safeParse(outcome.result);
  if (!parsed.success) return [{ kind: 'log', storyKey: pc.record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const plan = pc.po.plan;
  if (plan === undefined) return [];
  const stop = blocking(parsed.data.findings);
  return stop.length > 0 ? fixPlan(pc, { plan: plan.plan, tasks: plan.tasks }, stop, `${String(stop.length)} findings of the plan review`) : passed(pc, { plan: plan.plan, tasks: plan.tasks });
}

function isUnit(outcome: Outcome | undefined, id: string): outcome is UnitDone {
  return outcome?.step === 'unit' && outcome.ok && outcome.promptId === id;
}

/** The rule of the part states `PLANNING` and `PLAN_REVIEW` (FR-309). */
export function decidePlanning(pc: PartContext): Action[] {
  const last = lastOf(pc);
  if (last === undefined) {
    if (pc.part.state === 'PLAN_REVIEW' && pc.po.plan !== undefined && pc.specPart !== undefined) {
      const variables = { plan: pc.po.plan.plan, tasks: JSON.stringify(pc.po.plan.tasks, null, 2), specPart: pc.specPart.content };
      return [partUnit(pc, REVIEW, { variables })];
    }
    return [partUnit(pc, WRITE)];
  }
  if (!last.ok) return [];
  if (isUnit(last, WRITE) || isUnit(last, FIX)) return afterPlanResult(pc, last);
  if (isUnit(last, REVIEW)) return afterReview(pc, last);
  return [];
}
