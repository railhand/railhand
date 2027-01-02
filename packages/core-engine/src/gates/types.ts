import type { Clock, CoverageReader, ErrorKind, ExecOptions, ExecResult, Finding, GateId, GateStatus, ModuleLogger, ReviewCheck } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import type { GitGuard } from '../runs/git-guard.ts';
import type { ContextFile, UnitInput, UnitResult } from '../runs/types.ts';

/** The `exec` helper of the platform (FR-805) or a test double of it. */
export type GateExec = (command: string, args: string[], options?: ExecOptions) => Promise<ExecResult>;

/** The small part of `UnitRunner` that Gates 1 and 6 need. `UnitRunner` fits it. */
export interface ReviewRunner {
  run(input: UnitInput): Promise<UnitResult>;
}

/** The commands of `profile.md` (quality-gates section 3.1). An empty or missing command means "not set". */
export interface ProfileCommands {
  /** Installs the dependencies of the repository before the profile check, and in the checkout of a part before the agent and the gates. */
  install?: string;
  format?: string;
  lint?: string;
  build?: string;
  /** May have `{module}`. */
  fastTest?: string;
  fullCheck?: string;
  architecture?: string;
  complexity?: string;
  licenses?: string;
}

/** The keys of `profile.md` that the gates read. */
export interface GateProfile {
  commands: ProfileCommands;
  /** The coverage report, relative to the checkout. */
  coverageReport?: string;
  coverageFormat?: string;
  /** Folders of test results, relative to the checkout. They are deleted before Gate 3. */
  testResults?: string[];
  /** Test groups that the PR report lists as "not run". */
  skipTests?: string[];
  protectedPaths?: string[];
  generatedPaths?: string[];
  /** The module folders of the repository, relative to the checkout, for `{module}` of `fastTest` (AC-404.2). */
  modules?: string[];
  /** Minutes per command key. Default 30, `fullCheck` 60. */
  timeouts?: Record<string, number>;
}

/** The settings of the gates (`gates.*` of the core config) and the fix round limit. */
export interface GateSettings {
  gates: CoreConfig['gates'];
  maxFixRounds: number;
}

/** The status of one check inside a gate. */
export interface CheckResult {
  id: string;
  status: GateStatus;
  reason: string;
  command?: string;
  exitCode?: number;
  durationMs?: number;
}

/** A method with its CRAP score (FR-406). */
export interface CrapEntry {
  path: string;
  method: string;
  firstLine: number;
  complexity: number;
  coverage: number;
  crap: number;
}

/** A file that the part changed, but another running part plans to change (AC-408.6). */
export interface TouchConflict {
  path: string;
  /** The number of the other running part. */
  part: number;
}

/** One rule that Gate 5 found broken. */
export interface Violation {
  rule: string;
  path?: string;
  line?: number;
  detail: string;
}

/** The findings of one review run (Gate 1 or Gate 6). */
export interface ReviewOutcome {
  /** The prompt ID, or the ID of the plugin review check. */
  id: string;
  /** `core` for the two fixed reviews, `plugin` for review checks of plugins. */
  origin: 'core' | 'plugin';
  findings: Finding[];
  /** Findings without `ruleId`. They are dropped (AC-409.2). */
  dropped: number;
  costUsd: number;
}

/** The facts of a failed review run besides its kind, so the Team Lead treats the gate like a failed unit (AC-702.7, AC-703.2, AC-703.6). */
export interface GateErrorFacts {
  system?: string;
  httpStatus?: number;
  retryAfterMs?: number;
  /** How the run ended, for example `waiting-for-input`. */
  outcome?: string;
  /** The folder with the full log. */
  runDir?: string;
}

/** The result of one gate (AC-401.1). */
export interface GateResult {
  gate: GateId;
  name: string;
  status: GateStatus;
  /** The commands that ran, separated by a comma. Empty when no command ran. */
  command: string;
  exitCode?: number;
  durationMs: number;
  /** At most 200 lines of the log of the failed command (FR-410). */
  excerpt: string;
  reason: string;
  checks: CheckResult[];
  /** The error kind for the Team Lead when the status is `ERROR` (AC-401.3). */
  errorKind?: ErrorKind;
  /** More facts of the error, for a failed review run of Gate 1 or Gate 6. */
  errorFacts?: GateErrorFacts;
  /** Gate 2: the files that the format command changed. They go into the commit of the part. */
  changedFiles?: string[];
  /** Gate 3: the new code coverage in percent. */
  coveragePercent?: number;
  /** Gate 3: the methods over the CRAP limit, highest first. */
  crap?: CrapEntry[];
  /** Gate 3: the test groups of `skipTests`. */
  notRun?: string[];
  /** Gate 5: the broken rules. */
  violations?: Violation[];
  /** Gate 5: files that another running part plans to change. */
  conflicts?: TouchConflict[];
  /** Gate 5: the diff adds a dependency. */
  addsDependency?: boolean;
  /** Gates 1 and 6: the review runs. */
  reviews?: ReviewOutcome[];
  /** Gate 1: the findings of the script. */
  scriptFindings?: Finding[];
}

/** The plan of a part, as far as the gates need it. */
export interface PartPlan {
  /** The number of the part. */
  part: number;
  /** The files and folders that the plan says the part changes. A folder path ends with `/`. Globs are allowed. */
  touches: string[];
  /** The task text of the plan, for the fix input. */
  task: string;
  /** True when the plan has no tasks (its files are missing), so Gate 5 can not check `touches`. */
  noPlan?: boolean;
}

/** The touches of another running part. */
export interface PlanTouches {
  part: number;
  touches: string[];
}

/** The input of `runGates`. */
export interface GateInput {
  storyKey: string;
  partNumber: number;
  /** The gate round, used for the unit IDs of the reviews. */
  round: number;
  /** The checkout of the part. */
  checkout: string;
  /** The folder for the run directories of the reviews. */
  baseDir: string;
  /** The ref that the part started from, for the merge base (FR-405), for example `origin/main`. */
  baseRef: string;
  profile: GateProfile;
  settings: GateSettings;
  plan: PartPlan;
  others: PlanTouches[];
  /** The modules that the fix round changed, for `{module}` of `fastTest`. */
  changedModules: string[];
  /** `fix` runs `fastTest`, `pre-pr` runs `fullCheck` once (AC-404.2). */
  testMode: 'fix' | 'pre-pr';
  /** The gates to run. Default 2 to 6. */
  gates?: readonly GateId[];
  /** The environment of the commands. The gates never read `process.env`. */
  env: Record<string, string>;
  /** Paths from `overrides.md` (AC-408.2). */
  overridePaths?: string[];
  /** Files that the format command changed in an earlier call (AC-408.6). */
  formatChanged?: string[];
  /** The text of the spec part, for Gate 6. */
  specPart: string;
  /** The saved results of Gates 2 to 5 as Markdown, for Gate 6 when this call did not run them (AC-409.3). */
  gateResults?: string;
  /** More context files of the Gate 6 reviews, for example the knowledge files and the plan (AC-601.1). */
  contextFiles?: readonly ContextFile[];
  /** The knowledge text, for the standards review. */
  repoKnowledge: string;
  /** Review checks of plugins (AC-409.1). */
  reviewChecks?: readonly ReviewCheck[];
  /** The name of the gitleaks program. Default `gitleaks`. */
  gitleaks?: string;
  /** A stop, the kill switch and `cancel` abort it. It stops `commands.install`. */
  signal?: AbortSignal;
}

/** The things that `runGates` uses from outside (quality-gates section 3.3). */
export interface GateDeps {
  exec: GateExec;
  coverage: readonly CoverageReader[];
  agents: ReviewRunner;
  clock: Clock;
  /** Hides secrets in the output of a command, before it is cut to a log excerpt (AC-804.5). */
  mask(text: string): string;
  logger?: ModuleLogger;
  /** The git guard of the profile commands (AC-606.11). */
  gitGuard?: Pick<GitGuard, 'around'>;
}

/** The order of the results, by how bad they are. */
export const STATUS_RANK: Record<GateStatus, number> = { PASSED: 0, NOT_VERIFIED: 1, FAILED: 2, ERROR: 3 };

/** The worst of some statuses. No status gives `PASSED`. */
export function worstStatus(statuses: readonly GateStatus[]): GateStatus {
  let worst: GateStatus = 'PASSED';
  for (const status of statuses) if (STATUS_RANK[status] > STATUS_RANK[worst]) worst = status;
  return worst;
}
