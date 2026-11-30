import type { AgentRunInput } from '@railhand/core-api';

/** Options of `buildArgs` that a wrapper can set. */
export interface ArgsConfig {
  /** Added at the end of the argument list. */
  extraArgs?: string[];
}

/**
 * Builds the argument list of one Cursor CLI call (AC-1303.1).
 *
 * `--force` allows all tools, so the tool profile of the input cannot limit the agent here.
 * Read-only runs rely on the read-only guard of the engine (AC-1303.2, D-31).
 * The CLI has no flag for turns or budget, so `maxTurns` and `maxCostUsd` are not passed.
 * The prompt is not an argument. The runner sends it on stdin.
 */
export function buildArgs(input: AgentRunInput, config: ArgsConfig = {}): string[] {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--force',
    ...(input.model === undefined || input.model === '' ? [] : ['--model', input.model]),
    ...(input.resumeSessionId === undefined ? [] : ['--resume', input.resumeSessionId]),
    ...(config.extraArgs ?? []),
  ];
}
