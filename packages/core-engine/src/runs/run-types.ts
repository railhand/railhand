import type { AgentRunner, AgentUnit, Clock, ModuleLogger, OutputSchemaId, Prompt, PromptStore, ToolProfile } from '@railhand/core-api';
import type { ZodType } from 'zod';
import type { CoreConfig } from '../config/core-schema.ts';
import type { Masker } from '../log/mask.ts';
import type { LocalModelProbe } from '../local-model/probe.ts';
import type { RunLog } from '../log/run-log.ts';
import type { ResolvedRole } from '../prompts/roles.ts';
import type { GitGuard } from './git-guard.ts';
import type { LimitsConfig, RunLimits } from './profiles.ts';
import type { EnvAllow } from './sandbox.ts';
import type { ContextFile } from './types.ts';

/** The part of the config that unit runs read. */
export type RunConfig = LimitsConfig & Pick<CoreConfig, 'roles' | 'extraContext' | 'localModel'>;

/** What a run needs while the config has `localModel` (FR-608). */
export interface LocalRunDeps {
  /** The target and the served models, from the probe at the start. */
  probe: LocalModelProbe;
  /** The names of the cloud credentials that no run env may hold (AC-608.2). */
  drop: readonly string[];
}

/** What the unit runner needs from outside. */
export interface UnitRunnerDeps {
  clock: Clock;
  logger: ModuleLogger;
  masker: Masker;
  config: RunConfig;
  /** The work folder. Skills are in `<workDir>/skills/` and the `git` wrappers are in `<workDir>/sandbox-bin/`. */
  workDir: string;
  /** The env that the sandbox filters. The caller copies `process.env` once, no other code reads it. */
  baseEnv: Record<string, string>;
  /** Names of build credentials and of the model credential (AC-606.1). */
  envAllow?: Pick<EnvAllow, 'buildCredentials' | 'modelCredentials'>;
  platform?: NodeJS.Platform;
  /** The run log of a story. Default: the file `stories/<key>/logs/run-log.jsonl` of the work folder. */
  runLog?: (storyKey: string) => Pick<RunLog, 'append'>;
  /** The path of the real `git` for the wrapper. Default: the first `git` on `PATH` of `baseEnv`. */
  realGit?: string;
  /** How long a run may take to end after its tree was stopped. Default 10 s. */
  graceMs?: number;
  /** Set while the config has `localModel` (FR-608). */
  local?: LocalRunDeps;
  /** The guard of the git settings of the checkouts (AC-606.10). Default: one with its records in `<workDir>/git-state/`. */
  gitGuard?: GitGuard;
}

/** Everything about one agent run, as the unit runner decided it. */
export interface RunSpec {
  unitId: string;
  unit: AgentUnit;
  storyKey: string;
  prompt: Prompt;
  role: ResolvedRole;
  schemaId: OutputSchemaId;
  schema: ZodType;
  profile: ToolProfile;
  vars: Record<string, string>;
  contextFiles: readonly ContextFile[];
  runDir: string;
  checkout?: string;
  untrustedCheckout?: true;
  profileEnv?: Record<string, string>;
  limits: RunLimits;
  extraSkills?: string[];
  signal?: AbortSignal;
}

/** The services of a run. */
export interface RunServices {
  agent: AgentRunner;
  store: PromptStore;
  deps: UnitRunnerDeps;
  gitGuard: GitGuard;
  /** The folder with the `git` and `gh` wrappers. It is made once. */
  wrapperDir(): Promise<string>;
}
