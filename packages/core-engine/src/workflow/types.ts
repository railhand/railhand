import type { Issue, Question, RoundAnswers, RunMode, Signal, Spec, SpecReview, StartRequest, StoryRecord } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { repositoryNormalizer } from '../engine/repo-resolve.ts';
import type { GateReport, KnowledgeResult, StepFailure } from '../engine/services.ts';
import type { PlannedReview } from '../runs/review-checks.ts';
import type { PartObservation } from './part-types.ts';

/** The settings that the workflow reads. `workflowConfig` makes it from the core config. */
export interface WorkflowConfig {
  mode: RunMode;
  /** The module ID of the tracker (`modules.tracker`). */
  tracker: string;
  limits: Pick<CoreConfig['limits'], 'maxFixRounds' | 'maxRefinementRounds' | 'maxParallelParts'>;
  /** Working days until a reminder (`notify.reminderWorkingDays`). */
  reminderWorkingDays: number;
  gates: { spec: CoreConfig['gates']['spec'] };
  ci: CoreConfig['ci'];
  review: CoreConfig['review'];
  /** True when a configured code host accepts the URL as a pull request URL (AC-303.2). It must be a pure function. */
  acceptsPullRequestUrl(url: string): boolean;
  /** Turns a repository value into `host:owner/name`, or `undefined` when no form fits (AC-814.2). It must be a pure function. */
  resolveRepository(value: string): string | undefined;
}

/** Makes the workflow settings from the core config. */
export function workflowConfig(
  core: CoreConfig,
  acceptsPullRequestUrl: (url: string) => boolean = () => false,
  resolveRepository: (value: string) => string | undefined = repositoryNormalizer(core.repositories.catalog, []),
): WorkflowConfig {
  return {
    mode: core.mode,
    tracker: core.modules.tracker,
    limits: core.limits,
    reminderWorkingDays: core.notify.reminderWorkingDays,
    gates: { spec: core.gates.spec },
    ci: core.ci,
    review: core.review,
    acceptsPullRequestUrl,
    resolveRepository,
  };
}

/** The fields that every outcome has. */
interface OutcomeBase {
  /** The outcome ID. For a unit it is the unit ID. It is added to `handled.commentIds` when the outcome is used. */
  id: string;
  /** The order of the outcomes of one story. */
  seq: number;
  /** The prompt ID, or `gate-<n>`, or `knowledge`. */
  promptId: string;
  partNumber?: number;
  round: number;
  /** A reference of the rule that started the step, for example a thread ID. */
  ref?: string;
  /** UTC time. */
  finishedAt: string;
}

/** A unit that gave a valid `result.json`. */
export interface UnitDone extends OutcomeBase {
  step: 'unit';
  ok: true;
  result: unknown;
  runDir: string;
  sessionId?: string;
  costUsd: number;
}

/** A gate run that ended without a tool failure. A gate with the status `ERROR` is saved as a `StepFailed`, never as a fix round. */
export interface GatesDone extends OutcomeBase {
  step: 'gates';
  ok: true;
  results: GateReport[];
}

/** A knowledge step. */
export interface KnowledgeDone extends OutcomeBase {
  step: 'knowledge';
  ok: true;
  result: KnowledgeResult;
}

/**
 * A rebase step (FR-316). `conflicts` lists the files that need a person or the agent. A rebase without conflicts is `clean`.
 * A `check` step (before the pull request) changes nothing: `moved` says if the default branch has commits that the part does not have.
 */
export interface RebaseDone extends OutcomeBase {
  step: 'rebase';
  ok: true;
  conflicts: string[];
  clean: boolean;
  check?: boolean;
  moved?: boolean;
}

/** A review request read its pull request (AC-320.1). `stopped` is set for a closed or merged pull request. */
export interface ReviewReadDone extends OutcomeBase {
  step: 'review-read';
  ok: true;
  stopped?: string;
  headSha: string;
  /** True when no issue of the tracker could be read (AC-320.2). */
  noIssue: boolean;
}

/** The diff checks of a review request and the plan of its review runs (AC-320.3). */
export interface ReviewGatesDone extends OutcomeBase {
  step: 'review-gates';
  ok: true;
  results: GateReport[];
  planned: PlannedReview[];
}

/** The review that was posted, or `url` missing when nothing was left to post (AC-320.5). */
export interface ReviewPostedDone extends OutcomeBase {
  step: 'review-posted';
  ok: true;
  url?: string;
  counts: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number>;
  skippedPosted: number;
  /** True when the diff was too large and was cut before the review runs. */
  diffCut?: boolean;
}

/** Any step that failed. The failure was already given to the Team Lead. The outcome stays until the Team Lead uses it. */
export interface StepFailed extends OutcomeBase {
  step: 'unit' | 'gates' | 'knowledge';
  ok: false;
  failure: StepFailure;
}

export type Outcome = UnitDone | GatesDone | KnowledgeDone | RebaseDone | ReviewReadDone | ReviewGatesDone | ReviewPostedDone | StepFailed;

/** The facts about the issue that the rules need. */
export type IssueFacts = Pick<Issue, 'text' | 'isFinal' | 'type'> & Partial<Pick<Issue, 'reporter' | 'assignee' | 'url' | 'title'>>;

/** A state file of a story that cannot be read. */
export interface BrokenFile {
  /** The name inside the story folder, for example `outcomes/000001-x.json`. */
  name: string;
  /** The error with the full path, for the log. */
  error: string;
}

/**
 * What `observe` read for one story in one tick (workflow section 4.1).
 * T-07 adds the fields for parts, pull requests and checks.
 */
export interface Observation {
  /** The outcomes that the story has not used yet, oldest first. */
  outcomes: Outcome[];
  /** The highest round number used so far for each `promptId`, used or not. */
  rounds: Record<string, number>;
  signals: Signal[];
  issue?: IssueFacts;
  /** The answers of the open question round, when the tracker has them. */
  answers?: RoundAnswers;
  /** The questions of the open round, to write the decisions. */
  roundQuestions?: Question[];
  /** The review of the spec, read only in `SPEC_REVIEW`. */
  review?: SpecReview;
  /** The Markdown of `decisions.md`. */
  decisionsText: string;
  /** The last spec that was written (`spec/spec.json`). */
  spec?: Spec;
  /** The state files of the story that cannot be read. Only the signals of a person count then (D-20, D-159). */
  brokenFiles?: BrokenFile[];
  /** Paths of generated files from `profile.md`, ignored when computing plan overlap edges (AC-308.5). */
  generatedPaths?: string[];
  /** The facts of each part, by part number. */
  parts?: Record<number, PartObservation>;
}

/** What `decideStart` needs for one start request (FR-302). */
export interface StartObservation {
  request: StartRequest;
  /** The record of the story, when it exists. A start request for a known story is a duplicate. */
  existing?: StoryRecord;
  /** The issue of the request, when it has a key and the tracker could read it. */
  issue?: Pick<Issue, 'key' | 'isFinal' | 'status'>;
  /** True for an explicit start of an unfinished story of the same owner that the tracker does not list (AC-302.8). */
  leftOut?: boolean;
}
