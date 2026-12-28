import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentRunInput, LocalModelTarget, ModuleContext } from '@railhand/core-api';
import { buildArgs, type PiArgsConfig } from './args.ts';

/** A sample folder for the arguments. No file is made there. It is below the temp folder of the system (AC-N03.4). */
const SAMPLE_DIR = join(tmpdir(), 'railhand-flags');

const HELP_TIMEOUT_MS = 20_000;

const TARGET: LocalModelTarget = { provider: 'splash', baseUrl: 'http://127.0.0.1:8000', contextWindow: 1000, maxOutputTokens: 100, inputModalities: ['text'], laterSystem: false };

/** One input that makes `buildArgs` write the flags of one kind of run. The values are only samples. */
function sampleInput(overrides: Partial<AgentRunInput>): AgentRunInput {
  return {
    unit: { id: 'check:flags:1', promptId: 'check', round: 1 },
    runDir: join(SAMPLE_DIR, 'run'),
    cwd: join(SAMPLE_DIR, 'checkout'),
    promptFile: join(SAMPLE_DIR, 'run', 'prompt.md'),
    toolProfile: 'read-only',
    model: 'sample-model',
    effort: 'low',
    maxTurns: 1,
    maxCostUsd: 1,
    timeoutMs: 1000,
    stallMs: 1000,
    env: {},
    onOutput: () => undefined,
    ...overrides,
  };
}

/**
 * The flags that a run can pass to the CLI: the distinct words that start with `-`. It covers a local run with skills, and a cloud run
 * with `authEnv` and a provider. A value of `--name=value` is cut off.
 */
export function flagsOf(config: PiArgsConfig): string[] {
  const flags = new Set<string>();
  const lists = [
    buildArgs(sampleInput({ localModel: TARGET }), { ...config, hasSkills: true }, 'linux'),
    buildArgs(sampleInput({}), { ...config, authEnv: 'SAMPLE_KEY', provider: config.provider ?? 'sample' }, 'linux'),
  ];
  for (const arg of lists.flat()) {
    if (/^--?[A-Za-z]/.test(arg)) flags.add(arg.split('=')[0] ?? arg);
  }
  return [...flags];
}

/** True when the help text names the flag as a whole word, for example `--print, -p` names `-p`. */
function helpNames(help: string, flag: string): boolean {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s,])${escaped}(?=[\\s,\\[<=]|$)`, 'm').test(help);
}

/**
 * Finds the flags that the installed CLI does not know (AC-1307.6). It reads the output of `<command> --help`, which costs nothing and needs
 * no login, and does not look at the version number. When the help text is empty, nothing is known, so no flag is reported.
 */
export async function findUnknownFlags(ctx: Pick<ModuleContext, 'exec'>, command: string, config: PiArgsConfig): Promise<string[]> {
  const result = await ctx.exec(command, ['--help'], { timeoutMs: HELP_TIMEOUT_MS });
  const help = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode !== 0 || !help.includes('--')) return [];
  return flagsOf(config).filter((flag) => !helpNames(help, flag));
}
