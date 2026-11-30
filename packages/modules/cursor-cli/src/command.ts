import type { ExecResult, ModuleContext } from '@railhand/core-api';
import { DEFAULT_COMMAND, FALLBACK_COMMAND } from './config.ts';

/** What the resolver uses of the module context. */
export type CommandContext = Pick<ModuleContext, 'exec'>;

const VERSION_TIMEOUT_MS = 20_000;

/** Reads the version from the output of `agent --version`, for example `2025.10.02-a1b2c3d`. */
export function parseVersion(output: string): string {
  const text = output.trim();
  return /\d{4}\.\d{2}\.\d{2}\S*|\d+\.\d+\.\d+\S*/.exec(text)?.[0] ?? text;
}

/** A program that answered `--version`. */
export interface ResolvedCommand {
  command: string;
  result: ExecResult;
}

/**
 * Finds the program to start (AC-1303.1). It runs `<command> --version`. WHEN the command is the
 * default `agent` and cannot start (not found), it tries `cursor-agent`. A command that the person
 * set in the config has no fallback. The error of the last try is thrown when no program starts.
 */
export async function resolveCommand(ctx: CommandContext, command: string, env?: Record<string, string>): Promise<ResolvedCommand> {
  const options = { timeoutMs: VERSION_TIMEOUT_MS, ...(env === undefined ? {} : { env }) };
  try {
    return { command, result: await ctx.exec(command, ['--version'], options) };
  } catch (error) {
    if (command !== DEFAULT_COMMAND) throw error;
    return { command: FALLBACK_COMMAND, result: await ctx.exec(FALLBACK_COMMAND, ['--version'], options) };
  }
}
