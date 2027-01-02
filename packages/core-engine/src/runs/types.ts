import type { OrchError, OutputSchemaId, outputSchemas } from '@railhand/core-api';
import type { z } from 'zod';
import type { LimitsOverride } from './profiles.ts';

/** One file for the `context/` folder of a run. Give `from` (a file or a folder to copy) or `content`. */
export interface ContextFile {
  /** The path inside `context/`. It must be relative and have no `..`. */
  name: string;
  from?: string;
  content?: string;
}

/**
 * An extra check of a result that passed the schema. It returns the problems as lines, or an empty list.
 * The runner never calls it with a result that failed the schema.
 */
export type ResultExtraCheck = (result: unknown) => readonly string[];

/** The input of `UnitRunner.run` (agent-runs section 3.1). */
export interface UnitInput {
  storyKey: string;
  /** Set for a unit of a part. The unit ID then has `-<NN>` after the story key. */
  partNumber?: number;
  promptId: string;
  round: number;
  /** The values of the `{{name}}` variables. Each variable of the prompt needs one, except `leadHint` and `extraContext`. */
  variables: Record<string, string>;
  contextFiles?: ContextFile[];
  /** The folder that holds `logs/agents/`: the story folder, or the sub-task folder. */
  baseDir: string;
  /** The checkout of the part. Without it the agent works in the run directory. */
  checkout?: string;
  /** Set for a review request: the checkout holds the pull request of another person. The agent module then loads no settings from it. */
  untrustedCheckout?: true;
  /** The `env` of the repository profile. The sandbox drops secret looking names. */
  profileEnv?: Record<string, string>;
  /** The folders of related repositories of the user that the prompt can name. A change of them is reported (AC-808.19). */
  localRelated?: string[];
  limits?: LimitsOverride;
  /** Skills that the engine adds to the skills of the role and of the prompt, for example `bug-fix-test-first` for a bug fix (AC-319.1). */
  extraSkills?: string[];
  /** The caller can stop the run, for example for the kill switch. */
  signal?: AbortSignal;
  /** Problems that the caller finds in a valid result get the same one repair run as a schema error (AC-601.3). */
  checkResult?: ResultExtraCheck;
}

/** How a unit ended when it did not give a result. `status` values of the agent module, and three of the engine. */
export type UnitFailureOutcome = 'stalled' | 'timeout' | 'crashed' | 'failed' | 'waiting-for-input' | 'missing-result' | 'invalid-result' | 'read-only-violation';

/** The typed result of each output schema. */
export type OutputOf<K extends OutputSchemaId> = z.infer<(typeof outputSchemas)[K]>;

/** A unit that gave a valid `result.json`. */
export interface UnitSuccess {
  ok: true;
  unitId: string;
  promptId: string;
  outputSchema: OutputSchemaId;
  /** The run directory that holds `result.json`. */
  runDir: string;
  /** The parsed `result.json`. Use `resultAs` to get the type. */
  result: unknown;
  /** The session ID of the agent, for the log only. No run continues a session. */
  sessionId?: string;
  costUsd: number;
  turns?: number;
  /** True when the first `result.json` was invalid and a `repair-result` run fixed it. */
  repaired: boolean;
  /** The number of agent runs (1, or 2 after a repair). */
  runs: number;
}

/** A unit that failed. `error.kind` is `agent` for every outcome of the agent (FR-601). */
export interface UnitFailure {
  ok: false;
  unitId: string;
  promptId: string;
  runDir: string;
  error: OrchError;
  outcome: UnitFailureOutcome;
  costUsd: number;
  runs: number;
  /**
   * The newest result of the unit that passed the schema and that `UnitInput.checkResult` refused. The unit is still a failure.
   * A caller can keep the good parts of it. Not set when the last run did not end with the status `completed`.
   */
  refusedResult?: unknown;
}

export type UnitResult = UnitSuccess | UnitFailure;
