import { isAbsolute, join } from 'node:path';
import type { Clock } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { expandModule, formatCommand, parseCommand } from '../knowledge/profile.ts';
import type { GitGuard } from '../runs/git-guard.ts';
import { excerpt, MAX_LOG_LINES } from './excerpt.ts';
import { NO_COMMAND } from './result.ts';
import type { CheckResult, GateExec, GateProfile } from './types.ts';

/** What a tool run needs. */
export interface ToolContext {
  exec: GateExec;
  clock: Clock;
  checkout: string;
  env: Record<string, string>;
  profile: GateProfile;
  /** Hides secrets (FR-804). */
  mask(text: string): string;
  /** Puts the git settings of the checkout back after each command (AC-606.11). */
  gitGuard?: Pick<GitGuard, 'around'>;
}

/** The outcome of one tool run: `ok` for exit code 0, `failed` for another exit code, `error` when the tool itself failed (AC-401.3). */
export interface ToolRun {
  kind: 'ok' | 'failed' | 'error';
  command: string;
  exitCode?: number;
  durationMs: number;
  output: string;
  reason: string;
}

/**
 * Splits a command line into the program and its arguments with `parseCommand`, the one parser of the approved grammar (D-27, AC-512.1).
 * Only double quotes group words. There is no shell, so no pipes and no variables. A line against the grammar gives an empty list.
 */
export function splitCommandLine(line: string): string[] {
  const parsed = parseCommand(line);
  return parsed.ok ? parsed.argv : [];
}

/**
 * The words of a command. `{module}` is put in after the parse, so a name with spaces or quotes stays one argument.
 * `shown` is the command as text for the report, with the module in it.
 */
function wordsOf(line: string, module: string | undefined): { words: string[]; shown: string } {
  const parsed = splitCommandLine(line);
  if (module === undefined) return { words: parsed, shown: line };
  const words = expandModule(parsed, module);
  return { words, shown: formatCommand(words) ?? words.join(' ') };
}

/**
 * The program of a command. A relative path with a folder, such as `./mvnw`, `scripts/test.sh` or `vendor\bin\tool`,
 * is a file of the repository, so it is looked for in the checkout. A plain name such as `mvn` is found on `PATH`.
 */
export function programPath(program: string, checkout: string): string {
  return /[\\/]/.test(program) && !isAbsolute(program) ? join(checkout, program) : program;
}

/** The time limit of a command in milliseconds: `timeouts` of the profile in minutes, default 30 and 60 for `fullCheck` (section 3.1). */
export function timeoutMs(profile: { timeouts?: Record<string, number> | undefined }, key: string): number {
  const minutes = profile.timeouts?.[key] ?? (key === 'fullCheck' ? 60 : 30);
  return minutes * 60_000;
}

function fail(command: string, durationMs: number, reason: string, exitCode?: number, output = ''): ToolRun {
  return { kind: 'error', command, durationMs, output, reason, ...(exitCode === undefined ? {} : { exitCode }) };
}

interface ToolOptions {
  input?: string;
  module?: string;
  signal?: AbortSignal;
}

/**
 * Runs one command of the profile in the checkout with `exec` (an argument list, no shell, no extra flag, FR-805 and AC-401.4).
 * `key` names the timeout. A program that cannot start, a stop by a signal and a timeout give `error`. `signal` stops the command.
 * The command runs code of the checkout, so the git guard is around it.
 */
export function runTool(ctx: ToolContext, key: string, line: string, options: ToolOptions = {}): Promise<ToolRun> {
  const run = (): Promise<ToolRun> => execTool(ctx, key, line, options);
  return ctx.gitGuard === undefined ? run() : ctx.gitGuard.around(ctx.checkout, run);
}

async function execTool(ctx: ToolContext, key: string, line: string, options: ToolOptions): Promise<ToolRun> {
  const { words, shown } = wordsOf(line, options.module);
  line = shown;
  const program = words[0] ?? '';
  const args = words.slice(1);
  const started = ctx.clock.now().getTime();
  const elapsed = (): number => Math.max(0, ctx.clock.now().getTime() - started);
  if (words.length === 0) return fail(line, 0, 'the command does not follow the grammar of profile commands');
  try {
    const result = await ctx.exec(programPath(program, ctx.checkout), args, {
      cwd: ctx.checkout,
      env: ctx.env,
      timeoutMs: timeoutMs(ctx.profile, key),
      ...(options.input === undefined ? {} : { input: options.input }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const output = result.stdout + (result.stderr === '' ? '' : `${result.stdout.endsWith('\n') || result.stdout === '' ? '' : '\n'}${result.stderr}`);
    if (result.timedOut) return fail(line, elapsed(), `timed out after ${String(timeoutMs(ctx.profile, key) / 60_000)} minutes`, undefined, output);
    if (result.exitCode === -1) return fail(line, elapsed(), 'the command was stopped by a signal', undefined, output);
    if (result.exitCode === 0) return { kind: 'ok', command: line, exitCode: 0, durationMs: elapsed(), output, reason: 'exit code 0' };
    return { kind: 'failed', command: line, exitCode: result.exitCode, durationMs: elapsed(), output, reason: `exit code ${String(result.exitCode)}` };
  } catch (error) {
    return fail(line, elapsed(), `cannot start ${program}: ${errorMessage(error)}`);
  }
}

/** The check of a tool run: exit code 0 passes, another exit code fails, a tool failure is an error. */
export function checkOfRun(id: string, run: ToolRun): CheckResult {
  const status = run.kind === 'ok' ? 'PASSED' : run.kind === 'failed' ? 'FAILED' : 'ERROR';
  return { id, status, reason: run.reason, command: run.command, ...(run.exitCode === undefined ? {} : { exitCode: run.exitCode }), durationMs: run.durationMs };
}

/** The log excerpt of a run that did not pass. It goes to a fix agent, so the whole output is masked before the cut (AC-804.5). */
export function excerptOfRun(ctx: Pick<ToolContext, 'mask'>, run: ToolRun): string {
  return run.kind === 'ok' ? '' : excerpt(ctx.mask(run.output === '' ? run.reason : run.output), MAX_LOG_LINES);
}

/** A check for a command that the profile does not set (AC-401.2). */
export function missingCommand(id: string): CheckResult {
  return { id, status: 'NOT_VERIFIED', reason: NO_COMMAND };
}

/** True when the profile has the command (not empty and not only spaces). */
export function hasCommand(line: string | undefined): line is string {
  return line !== undefined && line.trim() !== '';
}
