import type { PartRecord, PartState, PlanTask, SpecPart } from '@railhand/core-api';
import { globMatch } from '../gates/glob.ts';
import { effectiveState } from './part-state.ts';

/** `from` blocks `to`: part `to` waits until part `from` is `DONE`. */
export interface Edge {
  from: number;
  to: number;
}

/** The tasks of the current plan of one part. */
export interface PlanTasks {
  part: number;
  tasks: readonly PlanTask[];
}

/** Part states after `PLANNED`. A blocked part counts with the state before. */
const PAST_PLANNED: readonly PartState[] = ['CODING', 'GATES', 'AI_REVIEW', 'FIXING', 'PR_REVIEW', 'REBASING', 'HUMAN_REVIEW', 'DONE'];

function isPast(part: PartRecord | undefined): boolean {
  return part !== undefined && PAST_PLANNED.includes(effectiveState(part));
}

const isGlob = (entry: string): boolean => /[*?{]/.test(entry);

/** True when two `touches` entries can name the same file: equal paths, a folder above a path, or a glob that matches a path. */
export function entriesOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.endsWith('/') && (b.startsWith(a) || globMatch(a, b))) return true;
  if (b.endsWith('/') && (a.startsWith(b) || globMatch(b, a))) return true;
  if (isGlob(a) && !isGlob(b)) return globMatch(a, b);
  if (isGlob(b) && !isGlob(a)) return globMatch(b, a);
  return false;
}

function touchesOf(plan: PlanTasks | undefined): string[] {
  return plan === undefined ? [] : plan.tasks.flatMap((task) => task.touches);
}

/** True when the two plans touch the same file. */
export function plansOverlap(a: PlanTasks | undefined, b: PlanTasks | undefined): boolean {
  const left = touchesOf(a);
  const right = touchesOf(b);
  return left.some((x) => right.some((y) => entriesOverlap(x, y)));
}

function reaches(edges: readonly Edge[], from: number, to: number): boolean {
  const seen = new Set<number>();
  const stack = [from];
  while (stack.length > 0) {
    const at = stack.pop();
    if (at === undefined || seen.has(at)) continue;
    if (at === to) return true;
    seen.add(at);
    for (const edge of edges) if (edge.from === at) stack.push(edge.to);
  }
  return false;
}

/** The part numbers of the first cycle, or `undefined`. */
function findCycle(edges: readonly Edge[]): number[] | undefined {
  const nodes = [...new Set(edges.flatMap((edge) => [edge.from, edge.to]))];
  for (const node of nodes) {
    const next = edges.filter((edge) => edge.from === node).map((edge) => edge.to);
    if (next.some((other) => reaches(edges, other, node))) {
      return nodes.filter((other) => reaches(edges, node, other) && reaches(edges, other, node));
    }
  }
  return undefined;
}

/**
 * The dependency graph of the parts (FR-308). It holds the edges that the records already have (also those of a person, AC-308.3),
 * the `dependsOn` of the spec (AC-308.1) and one edge for each pair of plans that touch the same file. The lower part number comes first,
 * except a part that is past `PLANNED` always comes before a part that plans again (AC-308.2). Two parts that are both past `PLANNED` get no new edge.
 * An overlap never adds an edge against a path that already exists. It never removes an edge.
 */
export function buildDependencies(spec: readonly SpecPart[], plans: readonly PlanTasks[], parts: readonly PartRecord[]): { edges: Edge[]; cycle?: number[] } {
  const edges: Edge[] = [];
  const add = (edge: Edge): void => {
    if (edge.from !== edge.to && !edges.some((other) => other.from === edge.from && other.to === edge.to)) edges.push(edge);
  };
  for (const part of parts) for (const from of part.dependsOn) add({ from, to: part.number });
  for (const part of spec) for (const from of part.dependsOn) add({ from, to: part.number });
  const planOf = new Map(plans.map((plan) => [plan.part, plan]));
  const numbers = [...planOf.keys()].sort((a, b) => a - b);
  const stateOf = new Map(parts.map((part) => [part.number, part]));
  for (const [index, a] of numbers.entries()) {
    for (const b of numbers.slice(index + 1)) {
      if (!plansOverlap(planOf.get(a), planOf.get(b))) continue;
      const [pastA, pastB] = [isPast(stateOf.get(a)), isPast(stateOf.get(b))];
      if (pastA && pastB) continue;
      const edge: Edge = pastB && !pastA ? { from: b, to: a } : { from: a, to: b };
      if (!reaches(edges, edge.from, edge.to) && !reaches(edges, edge.to, edge.from)) add(edge);
    }
  }
  edges.sort((x, y) => x.from - y.from || x.to - y.to);
  const cycle = findCycle(edges);
  return cycle === undefined ? { edges } : { edges, cycle };
}
