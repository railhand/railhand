import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentRunInput } from '@railhand/core-api';
import { buildArgs, type ArgsConfig } from './args.ts';
import type { CommandContext } from './command.ts';

/** A sample folder for the arguments. No file is made there. It is below the temp folder of the system (AC-N03.4). */
const SAMPLE_DIR = join(tmpdir(), 'railhand-flags');

const HELP_TIMEOUT_MS = 20_000;

/** One input that makes `buildArgs` write every flag that it can write. The values are only samples. */
function sampleInput(): AgentRunInput {
  return {
    unit: { id: 'check:flags:1', promptId: 'check', round: 1 },
    runDir: join(SAMPLE_DIR, 'run'),
    cwd: join(SAMPLE_DIR, 'checkout'),
    promptFile: join(SAMPLE_DIR, 'run', 'prompt.md'),
    toolProfile: 'read-only',
    model: 'sample-model',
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
  for (const arg of buildArgs(sampleInput(), config)) {
    if (/^--?[A-Za-z]/.test(arg)) flags.add(arg.split('=')[0] ?? arg);
  }
  return [...flags];
}

/** True when the help text names the flag as a whole word, for example `-f, --force` names `--force`. */
function helpNames(help: string, flag: string): boolean {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s,])${escaped}(?=[\\s,\\[<=]|$)`, 'm').test(help);
}

/**
 * Finds the flags that the installed CLI does not know (AC-1307.6). It reads the output of `<command> --help`, which costs nothing and needs
 * no login. It does not start a probe with the flag itself, because `agent --resume` opens a full-screen session. It does not look at the
 * version number (AC-1307.2). When the help text is empty, nothing is known, so no flag is reported.
 */
export async function findUnknownFlags(ctx: CommandContext, command: string, config: ArgsConfig): Promise<string[]> {
  const result = await ctx.exec(command, ['--help'], { timeoutMs: HELP_TIMEOUT_MS });
  const help = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode !== 0 || !help.includes('--')) return [];
  return flagsOf(config).filter((flag) => !helpNames(help, flag));
}
