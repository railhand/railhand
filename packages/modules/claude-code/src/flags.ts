import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentRunInput, LocalModelTarget, ModuleContext, ToolProfile } from '@railhand/core-api';
import { buildArgs, type ArgsConfig } from './args.ts';
import { VERSION_TIMEOUT_MS } from './runner.ts';

/** A sample folder for the arguments. No file is made there. It is below the temp folder of the system (AC-N03.4). */
const SAMPLE_DIR = join(tmpdir(), 'railhand-flags');

/** The words that the CLI prints for a flag that it does not know. A known flag with no value gives another text. */
const UNKNOWN_FLAG = /unknown option|unexpected argument|unrecognized (option|argument)/i;

const PROFILES: readonly ToolProfile[] = ['read-only', 'edit-build', 'web-research'];

/** A sample local model. A run with it writes other flags than a cloud run, for example `--disallowedTools`. */
const SAMPLE_TARGET: LocalModelTarget = {
  provider: 'openai-compatible',
  baseUrl: 'http://127.0.0.1:1',
  contextWindow: 1,
  maxOutputTokens: 1,
  inputModalities: ['text'],
  laterSystem: false,
};

/**
 * The input of a cloud run. With this input and the same input for a local model, `buildArgs` writes every flag that it can
 * write. The values are only samples.
 */
function sampleInput(toolProfile: ToolProfile): AgentRunInput {
  return {
    unit: { id: 'check:flags:1', promptId: 'check', round: 1 },
    runDir: join(SAMPLE_DIR, 'run'),
    cwd: join(SAMPLE_DIR, 'checkout'),
    untrustedCheckout: true,
    promptFile: join(SAMPLE_DIR, 'run', 'prompt.md'),
    toolProfile,
    model: 'sample-model',
    effort: 'low',
    maxTurns: 1,
    maxCostUsd: 1,
    timeoutMs: 1000,
    stallMs: 1000,
    env: {},
    onOutput: () => undefined,
  };
}

/** The flags that a run can pass to the CLI: the distinct words that start with `-` (a value of `--name=value` is cut off). */
export function flagsOf(config: ArgsConfig): string[] {
  const flags = new Set<string>();
  for (const profile of PROFILES) {
    const cloud = sampleInput(profile);
    for (const arg of [...buildArgs(cloud, config), ...buildArgs({ ...cloud, localModel: SAMPLE_TARGET }, config)]) {
      if (/^--?[A-Za-z]/.test(arg)) flags.add(arg.split('=')[0] ?? arg);
    }
  }
  return [...flags];
}

/**
 * Finds the flags that the installed CLI does not know (AC-1307.6). The call `claude -p <flag>` with an empty input never reaches the model:
 * a known flag gives an error about a missing prompt or value, and an unknown flag gives "unknown option". So the check is free and
 * needs no login. It does not look at the version number (AC-1302.2).
 */
export async function findUnknownFlags(ctx: ModuleContext, command: string, config: ArgsConfig): Promise<string[]> {
  const probe = async (flag: string): Promise<string | undefined> => {
    const result = await ctx.exec(command, ['-p', flag], { input: '', timeoutMs: VERSION_TIMEOUT_MS });
    return UNKNOWN_FLAG.test(`${result.stdout}\n${result.stderr}`) ? flag : undefined;
  };
  const answers = await Promise.all(flagsOf(config).filter((flag) => flag !== '-p').map(probe));
  return answers.filter((flag) => flag !== undefined);
}
