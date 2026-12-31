import type { ErrorKind, Finding, GateId, GateStatus, QuestionRound, RoundAnswers, SpecFiles, StoryKind, StoryRecord, TrackerUser } from '@railhand/core-api';
import type { CheckResult, GateErrorFacts, ReviewOutcome } from '../gates/types.ts';
import type { PlannedReview } from '../runs/review-checks.ts';
import type { ContextFile, UnitInput, UnitResult } from '../runs/types.ts';
import type { Autonomy } from '../workflow/part-types.ts';

/**
 * The four service interfaces of the action executor (workflow section 4.4).
 * The executor only knows these interfaces. Each one has a real implementation in another task
 * and a small fake in the tests. The composition root (T-11) joins the real classes to them.
 */

/** Runs one agent unit. `UnitRunner` of T-05 implements it. */
export interface UnitService {
  run(unit: UnitInput): Promise<UnitResult>;
}

/** The input of a gate run: Gate 1 (the story spec) or the code gates of a part. */
export type GateRequest = SpecGateRequest | CodeGateRequest;

/** The files and folders that a part plans to change (the `touches` of its tasks). */
export interface PartTouches {
  part: number;
  touches: string[];
}

/**
 * The input of the code gates of a part (FR-401). The executor knows only what is here. The adapter of the composition root (T-11)
 * adds the profile of the repository (`GateProfile`), the settings, the environment and the review checks of plugins, runs
 * `runGates`, and makes a `GateReport` of each `GateResult`. For `autonomy: 'build-only'` the adapter first calls `forAutonomy` on the profile (AC-312.7).
 */
export interface CodeGateRequest {
  gate: 'code';
  storyKey: string;
  storyKind: StoryKind;
  partNumber: number;
  /** `fix` runs Gates 2 to 5 with `fastTest`, `pre-pr` runs Gates 2 to 5 with `fullCheck`, `review` runs Gate 6 only. */
  stage: 'fix' | 'pre-pr' | 'review';
  /** The number of this gate run. It is part of the unit IDs of the reviews. */
  round: number;
  /** The checkout of the part. */
  checkout: string;
  /** The sub-task folder. The review run directories are made below it. */
  baseDir: string;
  /** The ref that the part started from, for example `origin/main`. */
  baseRef: string;
  repository: string;
  autonomy: Autonomy;
  plan: { part: number; touches: string[]; task: string; noPlan?: boolean };
  /** The touches of the other parts that are running (AC-408.6). */
  others: PartTouches[];
  specPart: string;
  repoKnowledge: string;
  /** The saved Markdown results of Gates 2 to 5 (`gate-results.md`), for Gate 6 (AC-409.3). */
  gateResults?: string;
  /** More context files for the Gate 6 reviews: the knowledge files and the plan (AC-601.1). */
  contextFiles?: ContextFile[];
  /** A stop, the kill switch and `cancel` abort it. It stops `commands.install`. */
  signal?: AbortSignal;
}

/** The install of the dependencies in the checkout of a part, before an agent works there (AC-401.6). */
export interface InstallRequest {
  repository: string;
  checkout: string;
  signal?: AbortSignal;
}

/** The input of Gate 1, the checks of the story spec (FR-402). */
export interface SpecGateRequest {
  gate: 1;
  storyKey: string;
  storyKind: StoryKind;
  /** The number of this gate run. It is part of the unit IDs of the review run. */
  round: number;
  /** The story folder. The review run directories are made below it. */
  baseDir: string;
  /** The target repository as `host:owner/name`, so the review can read the knowledge files. */
  repository?: string;
  spec: SpecFiles;
  /** The knowledge text at the versions of the story record (AC-501.2). Without it the adapter reads the current files. */
  repoKnowledge?: string;
  /** The Markdown of `decisions.md`. */
  decisions: string;
  /** The mandatory sections of the story kind (`gates.spec.sections`). */
  sections: string[];
  /** The words that need a number in the same sentence (`gates.spec.vagueWords`). */
  vagueWords: string[];
  /** A stop, the kill switch and `cancel` abort it. It stops the run of `review-spec`. */
  signal?: AbortSignal;
}

/** The result of one gate (AC-401.1). `findings` holds the problems that a fix agent must repair. */
export interface GateReport {
  gate: GateId;
  status: GateStatus;
  /** The error kind for the Team Lead when the status is `ERROR` (AC-401.3). */
  errorKind?: ErrorKind;
  /** The facts of a failed review run of Gate 1 or Gate 6. */
  errorFacts?: GateErrorFacts;
  command: string;
  exitCode?: number;
  durationMs: number;
  /** At most 200 log lines. */
  excerpt: string;
  reason: string;
  findings: Finding[];
  /** The name of the gate, for the report. */
  name?: string;
  /** Gate 5: files that another running part plans to change (AC-408.6). */
  conflicts?: { path: string; part: number }[];
  /** Gate 3: the test groups that did not run. */
  notRun?: string[];
  /** The checks of the gate. The report lists a check with the status `NOT_VERIFIED` as a warning (AC-412.1). */
  checks?: CheckResult[];
  /** Gates 1 and 6: the review runs, so the report can keep spec findings and standards findings apart (AC-412.1). */
  reviews?: ReviewOutcome[];
  /** Gate 1: the findings of the script. */
  scriptFindings?: Finding[];
}

/** The input of the diff only checks of a review request (AC-320.3). The checkout has the head of the pull request. */
export interface PullRequestGateRequest {
  storyKey: string;
  round: number;
  /** The checkout with the head of the pull request. */
  checkout: string;
  /** The story folder. */
  baseDir: string;
  /** The ref of the base branch, for example `origin/main`. */
  baseRef: string;
  repository: string;
}

/** The reports of Gate 5 for a pull request, and the review runs that apply (FR-607). */
export interface PullRequestGateResult {
  reports: GateReport[];
  planned: PlannedReview[];
}

/** Runs the quality gates (T-08 implements it). */
export interface GateService {
  run(input: GateRequest): Promise<GateReport[]>;
  /** The diff only checks of a review request. It builds and runs no code of the pull request (AC-320.4). */
  runPullRequest?(input: PullRequestGateRequest): Promise<PullRequestGateResult>;
  /** Runs `commands.install` of the approved profile in a part checkout. It gives the reason when the command failed. */
  install?(request: InstallRequest): Promise<string | undefined>;
}

/** The result of the knowledge step (FR-501, FR-512). */
export type KnowledgeResult =
  /** `warnings` are lines for the PR report, for example a best-practices file that is too old (AC-509.4). */
  | { status: 'ready'; versions: Record<string, string>; warnings?: string[] }
  | { status: 'needs-approval'; round: QuestionRound }
  | { status: 'blocked'; reason: string };

/** The result of an approval answer (AC-512.3, AC-512.4). */
export type KnowledgeAnswer =
  | { status: 'approved' }
  | { status: 'needs-approval'; round: QuestionRound }
  | { status: 'invalid'; reason: string };

/** What the caller of `prepare` can give. */
export interface KnowledgeCallOptions {
  /** Aborts the agent runs and the profile commands of the step. A stop, the kill switch and `cancel` abort it. */
  signal?: AbortSignal;
}

/** Prepares the repository knowledge of a story (T-09 implements it). */
export interface KnowledgeStep {
  /** `repository` is `host:owner/name`. The workflow posts the approval round. */
  prepare(repository: string, story: StoryRecord, options?: KnowledgeCallOptions): Promise<KnowledgeResult>;
  /** Gives the answers of a person to an approval round. The workflow calls `prepare` again after `approved`. */
  answer(repository: string, story: StoryRecord, answers: RoundAnswers, user: TrackerUser): Promise<KnowledgeAnswer>;
  /** Makes the source clone of the repository when it is missing (AC-808.7). Optional: a step without clones has none. */
  ensureSource?(repository: string, signal?: AbortSignal): Promise<void>;
}

/** One failure of a work unit for the Team Lead (FR-702). */
export interface StepFailure {
  storyKey: string;
  partNumber?: number;
  /** The unit ID, for example `TASK-0001:analyze-requirements:1`. */
  unitId: string;
  /** The prompt ID or the step name, for example `gate-1` or `knowledge`. */
  step: string;
  /** The state of the story or the part when the failure happened. */
  state: string;
  kind: ErrorKind;
  message: string;
  /** How a unit ended, for example `stalled` or `invalid-result`. */
  outcome?: string;
  /** The system that failed, for example `tracker` or `code-host`. */
  system?: string;
  httpStatus?: number;
  retryAfterMs?: number;
  logExcerpt?: string;
  /** The run directory with the full log. */
  runDir?: string;
  planProblem?: { reason: string; missing: string[] };
  /** UTC time. */
  time: string;
}

/** Keeps a failure for the next Team Lead tick (T-10 implements it). It never throws. */
export interface FailureSink {
  report(failure: StepFailure): void;
}

/** What the profile of a repository says that the workflow needs (AC-312.1, AC-312.6, AC-312.7). */
export interface RepoSettings {
  autonomy: Autonomy;
  /** `commitFormat` of `profile.md`. Without it the commit message follows Conventional Commits. */
  commitFormat?: string;
  /** Globs of the areas that the AI instruction files name for human review (AC-312.6). */
  humanReviewAreas: string[];
}

/** Reads the settings of the repository profile (T-11 reads `profile.md` of the knowledge). */
export interface ProfileService {
  settings(repository: string): Promise<RepoSettings>;
  /** The `env` of the approved profile for an agent run that builds the code (AC-606.1). An unapproved profile gives `{}`. */
  env?(repository: string): Promise<Record<string, string>>;
  /** The `generatedPaths` of `profile.md`, ignored by plan overlap dependency checks (AC-308.5). */
  generatedPaths?(repository: string): Promise<string[]>;
}

/** The services together. */
export interface ExecutorServices {
  units: UnitService;
  gates: GateService;
  knowledge: KnowledgeStep;
  failures: FailureSink;
  /** Settings of the repository profile. Without it every repository has `autonomy: full` and no review areas. */
  profiles?: ProfileService;
}
