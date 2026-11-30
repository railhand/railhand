import type { AgentRunner, AgentUnit, Clock, ModuleLogger, OutputSchemaId, Prompt, PromptStore, ToolProfile } from '@railhand/core-api';
import type { ZodType } from 'zod';
import type { CoreConfig } from '../config/core-schema.ts';
import type { Masker } from '../log/mask.ts';
import type { RunLog } from '../log/run-log.ts';
import type { ResolvedRole } from '../prompts/roles.ts';
import type { LimitsConfig, RunLimits } from './profiles.ts';
import type { EnvAllow } from './sandbox.ts';
import type { ContextFile } from './types.ts';

/** The part of the config that unit runs read. */
export type RunConfig = LimitsConfig & Pick<CoreConfig, 'roles' | 'extraContext'>;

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
  resumeSessionId?: string;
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
  /** The folder with the `git` and `gh` wrappers. It is made once. */
  wrapperDir(): Promise<string>;
  /** Sessions of stalled or crashed runs. They are never resumed (AC-602.2). */
  dropped: Set<string>;
}
