import type { DecisionRecord, ErrorKind, LastFailure, LeadDecisionAction, StoryRecord, StoryState } from '@railhand/core-api';
import type { StepFailure } from '../engine/services.ts';
import type { Action } from '../workflow/actions.ts';

/** One failure of a work unit. It comes from a failed outcome or from the `FailureSink` (FR-702). */
export type Failure = StepFailure;

/** The rule IDs of section 3.2 of the Team Lead spec. `ai` marks a decision of the advisor. */
export type LeadRule =
  | 'LEAD-TRANSIENT'
  | 'LEAD-TRANSIENT-LIMIT'
  | 'LEAD-PERMANENT'
  | 'LEAD-ASK'
  | 'LEAD-LIMIT'
  | 'LEAD-ORPHAN'
  | 'LEAD-STALL'
  | 'LEAD-INPUT'
  | 'LEAD-NO-PROGRESS'
  | 'LEAD-RESTART-LIMIT'
  | 'LEAD-BUDGET'
  | 'LEAD-BREAKER'
  | 'LEAD-KILL-SWITCH'
  | 'LEAD-SAME-FAILURE'
  | 'LEAD-ADVICE-LIMIT'
  | 'LEAD-ADVISOR-FAILED'
  | 'LEAD-STARVATION'
  | 'LEAD-START'
  | 'ai';

/** What to do after a failure of a kind (`teamLead.onError`). */
export type OnErrorAction = 'retry' | 'ask' | 'block';

/** The settings of the Team Lead. `leadConfig` makes it from the core config. */
export interface LeadConfig {
  killSwitch: boolean;
  /** True when the agent module reports the cost of a run (`costReport`, D-12). */
  costReport: boolean;
  /** True while the config has `localModel`: no run costs anything, so the cost check is always `ok` (AC-608.4). */
  localModel?: boolean;
  /** True when the role of the advisor runs locally in mixed mode (`localModel.roles`), so its run costs nothing (AC-608.11). */
  advisorLocal?: boolean;
  advisor: 'agent' | 'none';
  maxTransientRetries: number;
  maxAdviceCalls: number;
  maxLogLines: number;
  maxWaitMinutes: number;
  maxReadyHours: number;
  onError: Partial<Record<ErrorKind, OnErrorAction>>;
  breaker: { failures: number; cooldownMinutes: number };
  maxFixRounds: number;
  maxParallelRuns: number;
  maxParallelParts: number;
  maxRestarts: number;
  maxStoryCostUsd: number;
  /** `agent.maxCostUsd`, the most that one agent unit can cost. */
  agentMaxCostUsd: number;
}

/** The counters that limit what the Team Lead may do for one failure (AC-704.3). */
export interface Counters {
  /** Rounds that the fix loop of the failed unit has used. */
  fixRounds: number;
  adviceCalls: number;
  /** Transient retries of the unit so far. */
  transientRetries: number;
  restarts: number;
  replans: number;
}

/** The choice for one failure, before it is saved as a `DecisionRecord`. */
export interface LeadChoice {
  rule: LeadRule;
  action: LeadDecisionAction;
  reason: string;
  /** For `retry-with-hint`. */
  hint?: string;
  /** UTC time for `wait`. */
  waitUntil?: string;
  /** The report of the advisor, for a `block`. */
  report?: string;
}

/** The six tiers of the queue (AC-707.1). 1 runs first. */
export type Tier = 1 | 2 | 3 | 4 | 5 | 6;

/** One unit that is ready to run. The tick makes the list from the output of `decide`. */
export interface ReadyUnit {
  /** The unit ID, for example `TASK-0001-01:implement-part:1`. */
  id: string;
  storyKey: string;
  partNumber?: number;
  /** The prompt ID or the step name. */
  step: string;
  tier: Tier;
  /** Story priority from the tracker, 1 is the highest. */
  storyPriority: number;
  /** UTC time. */
  readySince: string;
  /** True for a unit that calls the agent module. The cost check applies to it. */
  agent: boolean;
  /** True when this specific unit runs on a local model in mixed mode (AC-608.11). */
  local?: boolean;
  /** The systems that the unit needs, by the names of `StepFailure.system`. */
  needs: string[];
  /** True when the unit was stopped by a restart of the process. */
  orphan?: boolean;
  /** The reason for the tier in plain words, for example `CI failed on PR #42`. */
  reason?: string;
  /** What the executor runs to start the unit. */
  actions: Action[];
}

/** A unit that runs now. */
export interface RunningUnit {
  id: string;
  storyKey: string;
  partNumber?: number;
  agent: boolean;
  /** True when this unit runs on a local model in mixed mode (AC-608.11). */
  local?: boolean;
  needs: string[];
  /** UTC time. */
  startedAt?: string;
}

/** The numbers of the fix loop after each round, oldest first (AC-703.3). */
export interface FixLoop {
  /** `undefined` for the story, else the part number. */
  partNumber?: number;
  /** The gate stage of the loop, for example `gates-fix` or `gate-6`. A loop belongs to one stage of one part. */
  stage?: string;
  /** Failed gates plus `CRITICAL` and `HIGH` findings, one number for each round. */
  counts: number[];
  /** The finding fingerprints of each round. */
  fingerprints: string[][];
  /** True while the loop waits for another fix. */
  open: boolean;
}

/** A failure record that is not closed yet (FR-706). */
export interface OpenRecord {
  id: string;
  /** The unit family, the unit ID without the round. */
  family: string;
  time: string;
  status: 'retrying' | 'waiting';
}

/** What the Team Lead needs to know about one story. `leadStoryOf` makes it from the record. */
export interface LeadStory {
  key: string;
  state: StoryState;
  priority: number;
  costUsd: number;
  counters: StoryRecord['counters'];
  due: StoryRecord['due'];
  decisions: DecisionRecord[];
  lastFailure?: LastFailure;
  /** The last failure of each unit family (the unit ID without the round), from the decisions in the run log. Wins over `lastFailure` (AC-704.5). */
  lastFailures?: Record<string, LastFailure>;
  /** `handled.commentIds` of the record. */
  markers: string[];
  /** Parts that are `BLOCKED` or `CANCELLED`. Their units do not start. */
  blockedParts: number[];
  /** Used fix rounds. The key is `story` or the part number. */
  fixRounds: Record<string, number>;
  /** Replans of each part. */
  replans: Record<string, number>;
  /** Failures that wait for a decision of the Team Lead. */
  failures: Failure[];
  loops: FixLoop[];
  openRecords: OpenRecord[];
  /** Units of the story that ended well, to close failure records. */
  succeeded: { family: string; time: string }[];
}

/** The state of the breaker of one system (AC-703.6). */
export interface BreakerState {
  system: string;
  /** Transient failures in a row while the breaker is closed. */
  failures: number;
  status: 'closed' | 'open' | 'half-open';
  /** UTC time when the breaker opened. */
  since?: string;
  /** The test unit of the half-open state. */
  testUnit?: string;
  /** UTC time when the test unit started. */
  testSince?: string;
}

/** Everything that one tick of the Team Lead decides from (AC-701.1). */
export interface LeadSnapshot {
  stories: LeadStory[];
  ready: ReadyUnit[];
  running: RunningUnit[];
  breakers: BreakerState[];
  /** The systems of units that ended well since the last tick. */
  successes: string[];
}

/** Starts one ready unit. */
export interface StartLeadAction {
  type: 'start';
  unit: ReadyUnit;
  /** `LEAD-STARVATION` when the unit waited too long, else it starts in its turn of the queue (`LEAD-START`). */
  rule?: LeadRule;
}

/** A choice for a failure. It is saved before it runs (AC-704.7). `saved` is true when the record has it already. */
export interface ResolveLeadAction {
  type: 'resolve';
  storyKey: string;
  failure: Failure;
  choice: LeadChoice;
  saved: boolean;
  inputs: Record<string, unknown>;
}

/** A failure that the rules cannot decide. The advisor gives advice and code checks it. */
export interface AskLeadAction {
  type: 'ask';
  storyKey: string;
  failure: Failure;
  rule: LeadRule;
  counters: Counters;
  inputs: Record<string, unknown>;
}

/** The wait of a failure is over. The failed outcome is used and the unit starts again. */
export interface ReleaseLeadAction {
  type: 'release';
  storyKey: string;
  failure: Failure;
}

/** Stops the story or the part and writes the report (FR-705). */
export interface BlockLeadAction {
  type: 'block';
  storyKey: string;
  partNumber?: number;
  rule: LeadRule;
  /** Starts with the reason code, for example `restart-limit: ...`. */
  reason: string;
  /** `advisor`: the advisor writes the report only. */
  reportBy: 'template' | 'advisor';
  failure?: Failure;
  /** The report that the advisor wrote earlier. */
  report?: string;
  inputs: Record<string, unknown>;
}

/** Counts one restart of an orphan unit. */
export interface RestartLeadAction {
  type: 'restart';
  storyKey: string;
  partNumber?: number;
  unit: string;
  /** The number of restarts after this one. */
  count: number;
}

/** Stops a running unit (kill switch). */
export interface StopRunLeadAction {
  type: 'stop-run';
  storyKey: string;
  unit: string;
  rule: LeadRule;
}

/** A ready unit waits until a time (AC-702.7). */
export interface WaitLeadAction {
  type: 'wait';
  storyKey: string;
  partNumber?: number;
  unit: string;
  /** UTC time. */
  until: string;
  rule: LeadRule;
  reason: string;
}

/** The new state of a breaker and the notification that goes with it. */
export interface BreakerLeadAction {
  type: 'breaker';
  state: BreakerState;
  event?: 'opened' | 'closed';
}

/** A note in the run log and a marker in the record, so it is written once. */
export interface NoteLeadAction {
  type: 'note';
  storyKey: string;
  marker: string;
  event: string;
  details: Record<string, unknown>;
}

/** Closes a failure record because the unit ended well. */
export interface CloseRecordLeadAction {
  type: 'close-record';
  storyKey: string;
  recordId: string;
  /** The unit family that ended well. Its count of transient retries ends. */
  family: string;
}

/** The actions of the Team Lead. `decideLead` returns them and `lead-actions.ts` runs all but `start`. */
export type LeadAction =
  | StartLeadAction
  | ResolveLeadAction
  | AskLeadAction
  | ReleaseLeadAction
  | BlockLeadAction
  | RestartLeadAction
  | StopRunLeadAction
  | WaitLeadAction
  | BreakerLeadAction
  | NoteLeadAction
  | CloseRecordLeadAction;

/** A `LeadAction` that the executor runs. */
export type ExecutableLeadAction = Exclude<LeadAction, StartLeadAction>;

/** The one `Action` kind of the Team Lead. It wraps an `ExecutableLeadAction`, so the executor needs one handler (team-lead section 3.3). */
export interface LeadActionAction {
  kind: 'lead';
  /** The story of the action. A breaker has `(process)`. */
  storyKey: string;
  action: ExecutableLeadAction;
}
