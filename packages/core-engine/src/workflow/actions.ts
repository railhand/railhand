import type { Notification, QuestionRound, RequirementsReview, RoundAnswers, Spec, SpecFiles, StartRequest, StoryKind, StoryState, TrackerMessage } from '@railhand/core-api';
import type { StepFailure } from '../engine/services.ts';
import type { LeadActionAction } from '../lead/types.ts';
import type { DeliveryAction, PartAction, PartCounterName, RunCodeGatesAction } from './part-actions.ts';
import type { ReviewAction } from './review-actions.ts';

export type * from './part-actions.ts';
export type * from './review-actions.ts';
export type { LeadActionAction } from '../lead/types.ts';

/**
 * The actions that `decide` returns and the executor runs (FR-301, workflow section 4.1).
 * Each kind has one entry in `HANDLERS` of the executor and one in `META` of `src/actions/action-meta.ts`. A write action has an `idempotencyKey` (section 4.2).
 * The part and delivery kinds are in `part-actions.ts`. Add a type there and one line in each of the two tables.
 */

/** Changes of the story record that go with a state change. */
export interface RecordPatch {
  repository?: string;
  kind?: StoryKind;
  pullRequestUrl?: string;
  knowledgeVersions?: Record<string, string>;
  /** Sets story counters, for example to 0 when a story is resumed (AC-318.2) or the spec fix loop after a publish. */
  counters?: { refinementRounds?: number; specFixRounds?: number };
}

/** The counters that a unit increases when it ends. */
export type UnitCounter = 'specFixRounds';

/** One part that `upsert-subtasks` creates. */
export interface SubTaskPlan {
  number: number;
  title: string;
  slug: string;
  delivers: string;
  requirementIds: string[];
  /** The numbers of the parts that block this part. */
  dependsOn: number[];
  /** SHA-256 of the part document (AC-317.2). */
  specHash: string;
  /** True for a part whose spec changed. It goes back to `PLANNING` (AC-317.2). */
  changed?: boolean;
}

/** One answer of a person, written to `decisions.md` (AC-304.2). */
export interface DecisionEntry {
  /** `DEC-004`. */
  id: string;
  questionId: string;
  /** The title of the question, or its ID when the title is not known. */
  question: string;
  /** What the analysis found and why the question matters. */
  context?: string;
  /** All options of the question as text lines with their letters, the last one is "other". */
  options?: string[];
  /** The exact words of the person. */
  answer: string;
  /** The text of the option that the person chose with a letter. Left out for an answer in free words. */
  chosen?: string;
}

/** A notification before the executor knows the place (`where`). */
export interface NotifyInput extends Omit<Notification, 'where'> {
  /** A path or URL. Left out when `whereRef` is set. */
  where?: string;
  /** `spec-root` is the published spec, `story` is the story link or key. The executor makes the text. */
  whereRef?: 'spec-root' | 'story';
}

/** Takes a start request and saves the first record of the story (AC-302.1). */
export interface AcceptStartAction {
  kind: 'accept-start';
  request: StartRequest;
  owner: string;
  idempotencyKey: string;
  /** The story has a record. Only the tracker takes it again (AC-302.8). */
  takeBack?: boolean;
}

/** Adopts the pull request of a `pr-fix` story as its only part, in the state `PR_REVIEW` (AC-321.2). */
export interface AdoptPrAction {
  kind: 'adopt-pr';
  storyKey: string;
  url: string;
  idempotencyKey: string;
}

/** Changes the state of the story, sets the tracker status and marks outcomes as used. */
export interface SetStateAction {
  kind: 'set-state';
  storyKey: string;
  to: StoryState;
  /** The state to return to. Not set means no saved state. */
  stateBefore?: StoryState;
  reason: string;
  /** IDs that are added to `handled.commentIds` in the same save (used outcomes and answered rounds). */
  handle?: string[];
  patch?: RecordPatch;
  /** Only writes the tracker status of the state that the record has, after a write that failed. */
  sync?: true;
  idempotencyKey: string;
}

/** Changes the record without a state change. It does not write to the tracker. */
export interface UpdateRecordAction {
  kind: 'update-record';
  storyKey: string;
  handle?: string[];
  patch?: RecordPatch;
}

/** Runs one agent unit. The executor builds the prompt variables that need reading ports. */
export interface RunUnitAction {
  kind: 'run-unit';
  storyKey: string;
  promptId: string;
  round: number;
  partNumber?: number;
  /** Variables that the rule already knows. They win over the variables that the executor builds. */
  variables?: Record<string, string>;
  /** The counter that the executor increases when the unit has ended. */
  increments?: UnitCounter;
  /** The counter of the part that the executor increases when the unit has ended (FR-411). */
  partCounter?: PartCounterName;
  /** A reference that the outcome keeps, for example the ID of the thread that a unit handles. */
  ref?: string;
}

/** Runs the knowledge step (FR-501). With `answers` it first gives the approval answers of a person to the service (FR-512). */
export interface PrepareKnowledgeAction {
  kind: 'prepare-knowledge';
  storyKey: string;
  repository: string;
  round: number;
  answers?: RoundAnswers;
}

/** Runs Gate 1 on a spec (FR-402). */
export interface RunGatesAction {
  kind: 'run-gates';
  storyKey: string;
  gate: 1;
  round: number;
  spec: SpecFiles;
  /** The mandatory sections of the story kind (`gates.spec.sections`, AC-319.1). */
  sections: string[];
  /** The words that need a number in the same sentence (`gates.spec.vagueWords`). */
  vagueWords: string[];
}

/** Posts a round of questions. `roundKind` `approval` is a profile approval round (FR-512). */
export interface PostQuestionsAction {
  kind: 'post-questions';
  storyKey: string;
  round: QuestionRound;
  roundKind: 'questions' | 'approval';
  idempotencyKey: string;
}

/** Posts a message to the story. */
export interface PostMessageAction {
  kind: 'post-message';
  storyKey: string;
  message: TrackerMessage;
  /** The issue to write to. Default: the story. A part message goes to the sub-task. */
  issueKey?: string;
  idempotencyKey: string;
}

/** Publishes the spec with `DocsStore.publishSpec` (AC-305.3). */
export interface PublishSpecAction {
  kind: 'publish-spec';
  storyKey: string;
  spec: SpecFiles;
  patch?: RecordPatch;
  idempotencyKey: string;
}

/** Asks the docs store for a new review, after a new publish (AC-306.3). */
export interface StartNewReviewAction {
  kind: 'start-new-review';
  storyKey: string;
  idempotencyKey: string;
}

/** Creates the sub-tasks of the approved spec and the part records (AC-306.4, FR-307). */
export interface UpsertSubtasksAction {
  kind: 'upsert-subtasks';
  storyKey: string;
  parts: SubTaskPlan[];
  /** Outcomes of changed parts that are used by this action. */
  handle?: string[];
  idempotencyKey: string;
}

/** Sends a notification to people. */
export interface NotifyAction {
  kind: 'notify';
  storyKey: string;
  notification: NotifyInput;
  idempotencyKey: string;
}

/** Writes the `limit` failure record of a block at a round limit (AC-702.13, AC-706.1). */
export interface RecordLimitAction {
  kind: 'record-limit';
  storyKey: string;
  partNumber?: number;
  /** The state of the story or the part that was blocked. */
  step: string;
  /** The rounds that the loop used, and its limit. */
  rounds: number;
  limit: number;
  reason: string;
  report: string;
  idempotencyKey: string;
}

/** Gives a failure to the Team Lead. */
export interface ReportFailureAction {
  kind: 'report-failure';
  failure: StepFailure;
}

/** Saves a due time in the record, so a restart keeps it (AC-702.5). */
export interface ScheduleAction {
  kind: 'schedule';
  storyKey: string;
  unit: string;
  /** UTC ISO time. */
  time: string;
}

/** Appends the answers of a person to `decisions.md`. */
export interface RecordDecisionsAction {
  kind: 'record-decisions';
  storyKey: string;
  entries: DecisionEntry[];
  idempotencyKey: string;
}

/** Writes `spec/index.md`, `spec/NN-<slug>.md` and `spec/spec.json` in the story folder (AC-305.1). */
export interface WriteSpecFilesAction {
  kind: 'write-spec-files';
  storyKey: string;
  spec: Spec;
}

/** Writes `requirements.md` in the story folder. */
export interface WriteRequirementsAction {
  kind: 'write-requirements';
  storyKey: string;
  review: RequirementsReview;
}

/** Writes one event to the run log without a change of any other system. */
export interface LogAction {
  kind: 'log';
  storyKey: string;
  event: string;
  details?: Record<string, unknown>;
}

/** What a failed or deferred action stops (AC-702.9 to AC-702.11). Every action can have these fields. */
export interface ActionScope {
  /** The number of the part whose rule gave the action. Only this part stops. Not set for an action of the story, which stops the whole story. */
  partKey?: number;
  /** Other parts that stop too, because the action changes what they wait for. */
  alsoStops?: number[];
  /** An action of the story that ends the work of all parts, so it does not run while one of them is stopped. */
  afterParts?: true;
}

type ActionShape =
  | AcceptStartAction
  | AdoptPrAction
  | SetStateAction
  | UpdateRecordAction
  | RunUnitAction
  | PrepareKnowledgeAction
  | RunGatesAction
  | PostQuestionsAction
  | PostMessageAction
  | PublishSpecAction
  | StartNewReviewAction
  | UpsertSubtasksAction
  | NotifyAction
  | RecordLimitAction
  | ReportFailureAction
  | ScheduleAction
  | RecordDecisionsAction
  | WriteSpecFilesAction
  | WriteRequirementsAction
  | LogAction
  | PartAction
  | DeliveryAction
  | RunCodeGatesAction
  | ReviewAction
  | LeadActionAction;

export type Action = ActionShape & ActionScope;

/** The kind of an action. */
export type ActionKind = Action['kind'];
