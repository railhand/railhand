import { breakerAllows, withTestUnit } from './breaker.ts';
import type { FailurePhase } from './decide-failures.ts';
import { blockKey } from './decide-failures.ts';
import { budgetCheck, budgetMarker, costsMoney, restartCheck } from './health.ts';
import { isStarved, orderReady } from './priority.ts';
import type { BreakerState, LeadAction, LeadConfig, LeadSnapshot, LeadStory, ReadyUnit } from './types.ts';

/** What the start phase needs. */
export interface StartInput {
  snapshot: LeadSnapshot;
  cfg: LeadConfig;
  now: Date;
  stories: ReadonlyMap<string, LeadStory>;
  phase: FailurePhase;
  /** The breaker states after this tick. The start phase marks test units in it. */
  breakers: Map<string, BreakerState>;
}

const INACTIVE = new Set(['BLOCKED', 'CANCELLED', 'DONE']);

/** True when the story and the part may start a unit. */
function active(story: LeadStory | undefined, unit: ReadyUnit, phase: FailurePhase): story is LeadStory {
  if (story === undefined || INACTIVE.has(story.state)) return false;
  if (unit.partNumber !== undefined && story.blockedParts.includes(unit.partNumber)) return false;
  return !phase.blocked.has(blockKey(story.key)) && !phase.blocked.has(blockKey(story.key, unit.partNumber));
}

function waiting(story: LeadStory, unit: ReadyUnit, now: Date, phase: FailurePhase): boolean {
  if (phase.waits.has(unit.id)) return true;
  return story.due.some((entry) => entry.unit === unit.id && Date.parse(entry.time) > now.getTime());
}

/** Systems of a unit whose breaker does not let it start, or `undefined` when it may start. */
function closedSystems(unit: ReadyUnit, breakers: ReadonlyMap<string, BreakerState>): BreakerState[] | undefined {
  const halfOpen: BreakerState[] = [];
  for (const system of unit.needs) {
    const state = breakers.get(system);
    if (!breakerAllows(state)) return undefined;
    if (state?.status === 'half-open') halfOpen.push(state);
  }
  return halfOpen;
}

function partsOf(snapshot: LeadSnapshot): Map<string, Set<number>> {
  const parts = new Map<string, Set<number>>();
  for (const unit of snapshot.running) {
    if (unit.partNumber === undefined) continue;
    parts.set(unit.storyKey, (parts.get(unit.storyKey) ?? new Set()).add(unit.partNumber));
  }
  return parts;
}

/** What the loop over the ready units keeps between units. */
interface LoopState {
  out: LeadAction[];
  running: Set<string>;
  partsRunning: Map<string, Set<number>>;
  blockedHere: Set<string>;
  /** The number of units of each story that cost money and run or start in this tick. */
  paid: Map<string, number>;
}

function countPaid(paid: Map<string, number>, unit: Pick<ReadyUnit, 'storyKey' | 'agent' | 'local'>, cfg: LeadConfig): void {
  if (costsMoney(unit, cfg)) paid.set(unit.storyKey, (paid.get(unit.storyKey) ?? 0) + 1);
}

function eligible(input: StartInput, state: LoopState, unit: ReadyUnit): LeadStory | undefined {
  const story = input.stories.get(unit.storyKey);
  if (state.running.has(unit.id) || !active(story, unit, input.phase)) return undefined;
  if (state.blockedHere.has(blockKey(unit.storyKey)) || state.blockedHere.has(blockKey(unit.storyKey, unit.partNumber))) return undefined;
  if (waiting(story, unit, input.now, input.phase)) return undefined;
  const parts = state.partsRunning.get(unit.storyKey) ?? new Set<number>();
  // One part has one checkout, so only one unit of a part runs at a time.
  if (unit.partNumber !== undefined && (parts.has(unit.partNumber) || parts.size >= input.cfg.maxParallelParts)) return undefined;
  return story;
}

function blockUnit(state: LoopState, story: LeadStory, unit: ReadyUnit, rule: 'LEAD-BUDGET' | 'LEAD-RESTART-LIMIT', reason: string, inputs: Record<string, unknown>, whole: boolean): void {
  const part = whole || unit.partNumber === undefined ? {} : { partNumber: unit.partNumber };
  state.out.push({ type: 'block', storyKey: story.key, rule, reason, reportBy: 'template', inputs, ...part });
  state.blockedHere.add(blockKey(story.key, whole ? undefined : unit.partNumber));
}

/** Runs the guards of one unit and adds its actions. Returns false when the unit does not start. */
function admit(input: StartInput, state: LoopState, story: LeadStory, unit: ReadyUnit): boolean {
  const { cfg, now, breakers } = input;
  const budget = budgetCheck(story, unit, cfg);
  if (budget.status === 'over') {
    blockUnit(state, story, unit, 'LEAD-BUDGET', `budget: ${budget.reason}`, { costUsd: story.costUsd, agentMaxCostUsd: cfg.agentMaxCostUsd, maxStoryCostUsd: cfg.maxStoryCostUsd }, true);
    return false;
  }
  // The unit fits alone, but not next to the units of the story that run now. It waits for them, with no block (AC-703.5).
  if (budgetCheck(story, unit, cfg, state.paid.get(story.key) ?? 0).status === 'over') return false;
  const tests = closedSystems(unit, breakers);
  if (tests === undefined) return false;
  if (unit.orphan === true) {
    const check = restartCheck(story, unit.id, cfg);
    if (check.limit) {
      const reason = `restart-limit: The unit ${unit.id} was stopped by a restart ${String(check.count)} times without a new saved state. Limit: ${String(cfg.maxRestarts)}.`;
      blockUnit(state, story, unit, 'LEAD-RESTART-LIMIT', reason, { unit: unit.id, restarts: check.count }, false);
      return false;
    }
    state.out.push({ type: 'restart', storyKey: story.key, ...(unit.partNumber === undefined ? {} : { partNumber: unit.partNumber }), unit: unit.id, count: check.count });
  }
  if (budget.status === 'not-verified' && !story.markers.includes(budgetMarker(story.key))) {
    state.out.push({ type: 'note', storyKey: story.key, marker: budgetMarker(story.key), event: 'budget-not-verified', details: { reason: 'The agent module has no costReport, so the story cost limit is NOT_VERIFIED.' } });
  }
  for (const half of tests) {
    const marked = withTestUnit(half, unit.id, now);
    breakers.set(half.system, marked);
    state.out.push({ type: 'breaker', state: marked });
  }
  return true;
}

/** Fills the free slots with the ready units in the order of FR-707, and checks cost, restarts and breakers. */
export function startActions(input: StartInput): LeadAction[] {
  const { snapshot, cfg, now } = input;
  const state: LoopState = { out: [], running: new Set(snapshot.running.map((unit) => unit.id)), partsRunning: partsOf(snapshot), blockedHere: new Set(), paid: new Map() };
  for (const unit of snapshot.running) countPaid(state.paid, unit, cfg);
  let slots = cfg.maxParallelRuns - snapshot.running.length;
  for (const unit of orderReady(snapshot.ready, now, cfg)) {
    if (slots <= 0) break;
    const story = eligible(input, state, unit);
    if (story === undefined || !admit(input, state, story, unit)) continue;
    state.out.push({ type: 'start', unit, ...(isStarved(unit, now, cfg) ? { rule: 'LEAD-STARVATION' as const } : {}) });
    countPaid(state.paid, unit, cfg);
    if (unit.partNumber !== undefined) state.partsRunning.set(story.key, (state.partsRunning.get(story.key) ?? new Set<number>()).add(unit.partNumber));
    slots -= 1;
  }
  return state.out;
}
