import { assertNever } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { tierOf } from '../lead/priority.ts';
import type { ReadyUnit, RunningUnit } from '../lead/types.ts';
import { formatUnitId } from '../runs/unit-id.ts';
import type { Action, PrepareKnowledgeAction, RunCodeGatesAction, RunGatesAction, RunUnitAction } from '../workflow/actions.ts';
import { partUnitId, stagePrompt } from '../workflow/ids.ts';
import type { Observation } from '../workflow/types.ts';

/** The actions that start a work unit. The Team Lead decides when they run (FR-701, FR-707). */
export type UnitStart = RunUnitAction | PrepareKnowledgeAction | RunGatesAction | RunCodeGatesAction;

/** True for an action that starts a unit. */
export function isUnitStart(action: Action): action is UnitStart {
  return action.kind === 'run-unit' || action.kind === 'prepare-knowledge' || action.kind === 'run-gates' || action.kind === 'run-code-gates';
}

/** The ID of the unit that an action starts. It is the unit ID of the outcome that the executor saves. */
export function startUnitId(action: UnitStart): string {
  switch (action.kind) {
    case 'run-unit':
      return formatUnitId({ storyKey: action.storyKey, promptId: action.promptId, round: action.round, ...(action.partNumber === undefined ? {} : { partNumber: action.partNumber }) });
    case 'prepare-knowledge':
      return `${action.storyKey}:knowledge:${String(action.round)}`;
    case 'run-gates':
      return `${action.storyKey}:gate-${String(action.gate)}:${String(action.round)}`;
    case 'run-code-gates':
      return partUnitId(action.storyKey, action.part, stagePrompt(action.stage), action.round);
    default:
      return assertNever(action);
  }
}

/** The part number of a unit start, if it belongs to a part. */
export function startPart(action: UnitStart): number | undefined {
  if (action.kind === 'run-code-gates') return action.part;
  return action.kind === 'run-unit' ? action.partNumber : undefined;
}

/** The step name of a unit start: the prompt ID, `knowledge`, `gate-1` or the gate stage. */
export function startStep(action: UnitStart): string {
  switch (action.kind) {
    case 'run-unit':
      return action.promptId;
    case 'prepare-knowledge':
      return 'knowledge';
    case 'run-gates':
      return `gate-${String(action.gate)}`;
    case 'run-code-gates':
      return stagePrompt(action.stage);
    default:
      return assertNever(action);
  }
}

/** The two lists that one `decide` result is split into. */
export interface SplitActions {
  /** Actions that run in the tick, in order. */
  instant: Action[];
  units: UnitStart[];
}

/** Splits the actions of `decide`: unit starts go to the Team Lead, the rest runs at once. */
export function splitActions(actions: readonly Action[]): SplitActions {
  const result: SplitActions = { instant: [], units: [] };
  for (const action of actions) {
    if (isUnitStart(action)) result.units.push(action);
    else result.instant.push(action);
  }
  return result;
}

/**
 * The instant actions without the checkout of a part that has a running unit. That checkout belongs to the agent of the unit.
 * A rule with no result yet asks for the checkout in each tick, and it would fetch and move the branch while the agent works.
 */
export function withoutBusyCheckouts(actions: readonly Action[], running: readonly RunningUnit[]): Action[] {
  return actions.filter((action) => action.kind !== 'create-checkout' || !running.some((unit) => unit.storyKey === action.storyKey && unit.partNumber === action.part));
}

/** What the tick knows when it makes a `ReadyUnit`. */
export interface ReadyContext {
  record: StoryRecord;
  obs: Observation;
  /** The module ID of the agent. It is the system name of agent failures. */
  agentSystem: string;
  /** UTC time when the unit was first seen as ready. */
  readySince: string;
  orphan: boolean;
  /** True when this specific unit uses a local model (mixed mode, AC-608.11). */
  local?: boolean;
}

/** True for a unit that calls the agent module. The cost check applies to it (AC-703.5). */
function usesAgent(action: UnitStart): boolean {
  return action.kind !== 'run-code-gates' || action.stage === 'review';
}

/** The systems that a unit needs, by the names of `StepFailure.system` (AC-703.6). */
function needsOf(action: UnitStart, agentSystem: string): string[] {
  if (action.kind === 'prepare-knowledge') return [agentSystem, 'code-host'];
  return usesAgent(action) ? [agentSystem] : [];
}

/** Makes the `ReadyUnit` of a unit start (team-lead section 3.3). The tier follows the state of the part or of the story. */
export function readyUnitOf(action: UnitStart, ctx: ReadyContext): ReadyUnit {
  const number = startPart(action);
  const part = number === undefined ? undefined : ctx.record.parts.find((entry) => entry.number === number);
  const open = number !== undefined && ctx.obs.parts?.[number]?.pr?.state === 'open';
  const tier = tierOf({ state: part?.state ?? ctx.record.state, review: ctx.record.kind === 'review', openPullRequest: open, step: startStep(action) });
  return {
    id: startUnitId(action),
    storyKey: ctx.record.key,
    ...(number === undefined ? {} : { partNumber: number }),
    step: startStep(action),
    tier,
    storyPriority: ctx.record.priority,
    readySince: ctx.readySince,
    agent: usesAgent(action),
    ...(ctx.local === true ? { local: true } : {}),
    needs: needsOf(action, ctx.agentSystem),
    ...(ctx.orphan ? { orphan: true } : {}),
    actions: [action],
  };
}
