import type { BestPracticesProvider, BestPracticesUpdate, Clock, KnowledgeRefresh, ModuleLogger, Notifier, OrchError, QuestionRound, RepoKnowledge, TrackerUser } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import type { KeyedMutex } from '../work/keyed-mutex.ts';
import type { GitGuard } from '../runs/git-guard.ts';
import type { EnvAllow } from '../runs/sandbox.ts';
import type { SkillScan } from '../prompts/skills.ts';
import type { KnownFiles } from './known-files.ts';

/** The four files that the analysis writes. */
export const CORE_KINDS = ['profile', 'standards', 'limitations', 'glossary'] as const;
export type CoreKind = (typeof CORE_KINDS)[number];

/** The kinds of a knowledge file that the orchestrator saves. */
export type KnowledgeKind = CoreKind | 'best-practices';

/** The kinds that `checkKnowledgeFile` knows. `library` and `library-index` are files of the best-practices library. */
export type CheckKind = KnowledgeKind | 'library' | 'library-index';

/** The front matter that the orchestrator keeps in each knowledge file (AC-505.1). */
export interface KnowledgeMeta {
  type: 'repo-knowledge';
  kind: KnowledgeKind;
  repository: string;
  created: string;
  updated: string;
  validated: string;
  sourceCommit: string;
  inputsHash: string;
  technology?: string;
  technologyVersion?: string;
  provider?: string;
  libraryFiles?: string[];
}

/** One input file of the inventory. */
export interface InputFile {
  path: string;
  category: string;
  sha256: string;
}

/** The content of `inventory.json` (AC-502.2). */
export interface Inventory {
  schemaVersion: 1;
  sourceCommit: string;
  /** The count of files per extension without the dot. Files without an extension count as `(none)`. */
  extensions: Record<string, number>;
  inputs: InputFile[];
}

/** The target repository of a knowledge step. */
export interface RepoRef {
  /** The folder name in `<workDir>/repos/`. */
  name: string;
  /** The folder name of the source clone, from `cloneKey`: host, owner and name. Default: `name`, which is unique only inside one work folder. */
  sourceKey?: string;
  /** What to clone from. The engine gives the clone URL of the code host. */
  sourceUrl: string;
  /** The real remote URL. `origin` is set to it. Default: `sourceUrl`. */
  remoteUrl?: string;
  defaultBranch: string;
  /** Variables for `git`, for example from `CodeHost.gitAuthEnv`. */
  gitEnv?: Record<string, string>;
}

/** The story that needs the knowledge. */
export interface StoryRef {
  key: string;
  owner: TrackerUser;
}

/** The history of the input files between two commits. */
export interface InputHistory {
  log: string;
  diff: string;
  added: string[];
  deleted: string[];
}

/** The `git` calls of the knowledge step (AC-501.3). The real one is `createSourceGit`. */
export interface KnowledgeGit {
  /** Makes or updates the full clone in `dir`. Returns the commit of `origin/<default>`. The `signal` ends a running `git` call. */
  sync(repo: RepoRef, dir: string, signal?: AbortSignal): Promise<string>;
  /** Puts the working tree of the clone back on `origin/<default>` and removes the files that git does not ignore. */
  reset(repo: RepoRef, dir: string): Promise<void>;
  /** The files of `origin/<branch>` (`git ls-tree -r --name-only`). */
  listFiles(dir: string, branch: string): Promise<string[]>;
  readFile(dir: string, path: string): Promise<Buffer>;
  /** `git log`, `git diff` and the added and deleted files of `paths` between two commits. */
  history(dir: string, from: string, to: string, paths: string[]): Promise<InputHistory>;
}

/**
 * The result of one agent unit. A failure never throws. `error` keeps the `OrchError` of a failed run so transient errors can be retried (AC-511.2).
 * `refusedResult` is a result that passed the schema and that `checkResult` refused (`UnitFailure.refusedResult`).
 */
export type UnitOutcome<T> = { ok: true; result: T } | { ok: false; message: string; error?: OrchError; refusedResult?: T };

/** What every unit call has. */
export interface UnitCall {
  storyKey: string;
  repository: string;
  round: number;
  /** The checkout that the unit reads. Not set for `update-best-practices`. */
  sourceDir?: string;
  variables: Record<string, string>;
  contextFiles?: { name: string; from?: string; content?: string }[];
  profileEnv?: Record<string, string>;
  /** Aborts the agent run. */
  signal?: AbortSignal;
}

/** The call of `analyze-repository`. `checkResult` lists the problems of a valid result, and the runner gives them to the one repair run (AC-601.3, AC-503.3). */
export interface AnalyzeCall extends UnitCall {
  checkResult?: (result: RepoKnowledge) => readonly string[];
}

/** The call of `refresh-knowledge`, with the same kind of result check as `AnalyzeCall` (AC-507.4). */
export interface RefreshCall extends UnitCall {
  checkResult?: (result: KnowledgeRefresh) => readonly string[];
}

/** The four agent runs of the knowledge step. The real one is `createKnowledgeUnits`. */
export interface KnowledgeUnits {
  analyze(call: AnalyzeCall): Promise<UnitOutcome<RepoKnowledge>>;
  refresh(call: RefreshCall): Promise<UnitOutcome<KnowledgeRefresh>>;
  fixProfile(call: UnitCall): Promise<UnitOutcome<KnowledgeRefresh>>;
  updateBestPractices(call: UnitCall): Promise<UnitOutcome<BestPracticesUpdate>>;
}

/** The result of a profile command. */
export interface CommandResult {
  exitCode: number;
  /** Standard output and error text, joined. */
  output: string;
  timedOut: boolean;
}

/** Runs a profile command with an argument list. A program that is missing rejects. */
export type CommandRunner = (argv: string[], options: { cwd: string; env: Record<string, string>; timeoutMs: number; signal?: AbortSignal }) => Promise<CommandResult>;

/** The settings of the service. */
export interface KnowledgeOptions {
  workDir: string;
  /** The managed clone root (AC-803.7). */
  cloneRoot: string;
  config: Pick<CoreConfig, 'knowledge' | 'bestPractices'>;
  logger: ModuleLogger;
  /** A copy of `process.env`. The sandbox filter decides what a profile command sees. */
  baseEnv: Record<string, string>;
  envAllow?: Pick<EnvAllow, 'buildCredentials'>;
  /** Default: the shipped `known-files.yaml` plus `config.knowledge.knownFiles`. */
  knownFiles?: KnownFiles;
  notifier?: Pick<Notifier, 'notify'>;
  /** The lock per repository (AC-802.6). Default: a new one. */
  mutex?: KeyedMutex;
  runCommand?: CommandRunner;
  /** The guard around the profile commands (AC-606.11). Default: one with its records in `<workDir>/git-state/`. */
  gitGuard?: GitGuard;
  /** Hides secrets in log excerpts that go to the agent. */
  mask?: (text: string) => string;
}

/** The result of `prepare`. */
export type PrepareResult =
  | { status: 'ready'; versions: Record<string, string>; warnings: string[] }
  | { status: 'needs-approval'; round: QuestionRound }
  | { status: 'blocked'; reason: string };

/** The result of `answer`. */
export type AnswerResult = { status: 'approved' } | { status: 'needs-approval'; round: QuestionRound } | { status: 'invalid'; reason: string };

/** Everything that the steps of one `prepare` call share. */
export interface KnowledgeContext {
  git: KnowledgeGit;
  units: KnowledgeUnits;
  provider: Pick<BestPracticesProvider, 'id' | 'list' | 'read'>;
  scan: SkillScan;
  clock: Clock;
  options: KnowledgeOptions;
  repo: RepoRef;
  story: StoryRef;
  /** `<workDir>/repos/<repo>/knowledge`. */
  dir: string;
  /** `<clone root>/.knowledge/<repo>` (AC-501.3, AC-803.7). */
  sourceDir: string;
  /** The files of `origin/<default branch>`. */
  files: string[];
  inventory: Inventory;
  /** The inventory of the last run, to find added and deleted input files. */
  previous: Inventory | undefined;
  commit: string;
  warnings: string[];
  force: boolean;
  /** What a person does after a block, when there is no story to resume (`knowledge refresh`). It ends the sentence "Fix the cause above, then ...". */
  nextStep?: string;
  /** Aborts the agent runs and the profile commands of the step (a stop, the kill switch, `cancel`). */
  signal?: AbortSignal;
}
