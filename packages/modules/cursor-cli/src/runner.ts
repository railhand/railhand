import { createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner, ModuleContext } from '@railhand/core-api';
import { buildArgs } from './args.ts';
import { parseVersion, resolveCommand } from './command.ts';
import { DEFAULT_COMMAND } from './config.ts';
import { isolateRun, type Isolation } from './isolation.ts';
import { decideOutcome, maskFinished } from './outcome.ts';
import { StreamParser } from './stream.ts';
import { refuseHooks } from './untrusted.ts';

/** What the runner uses of the module context. */
export type RunnerContext = Pick<ModuleContext, 'exec' | 'error' | 'logger' | 'mask' | 'dataDir' | 'paths'>;

/** Options of `createCursorCliRunner`. */
export interface CursorCliRunnerOptions {
  ctx: RunnerContext;
  /** The program to start. Default `agent`, with `cursor-agent` as fallback. */
  command?: string;
  /** `cursorCli.authEnv`: the variable with a Cursor API key. A run then gets a private home folder (AC-1303.23). */
  authEnv?: string;
  /** Added to the environment of the run. It wins over `AgentRunInput.env`. */
  extraEnv?: Record<string, string>;
  /** Added at the end of the argument list. */
  extraArgs?: string[];
  /** Added to the built-in texts of a login problem (AC-1308.2). */
  authPatterns?: readonly RegExp[];
  /** Added to the built-in texts of a short problem of the service (AC-1308.2). */
  transientPatterns?: readonly RegExp[];
}

/** No `skills` (D-13) and no `costReport` (D-12). The module has no web search tool of its own. */
export const CAPABILITIES: AgentCapabilities = {
  webSearch: false,
  model: true,
  skills: false,
  costReport: false,
};

/**
 * Opens `agent.log` and appends each line at once, so a run that is killed keeps its log. A write error logs a warning and does not stop the run (AC-1307.5).
 * A line is masked before the write, because the engine masks the file only when the run ends, and a killed orchestrator never does that (AC-804.3).
 */
async function openLog(ctx: RunnerContext, path: string): Promise<{ add(line: string): void; close(): Promise<void> }> {
  try {
    await writeFile(path, '');
  } catch (error) {
    ctx.logger.warn('agent.log cannot be written', { error: error instanceof Error ? error.message : String(error) });
    return { add: () => undefined, close: () => Promise.resolve() };
  }
  const stream = createWriteStream(path, { flags: 'a' });
  let failed = false;
  stream.on('error', (error) => {
    failed = true;
    ctx.logger.warn('agent.log cannot be written', { error: error.message });
  });
  return {
    add: (line) => {
      if (!failed) stream.write(`${ctx.mask?.(line) ?? line}\n`);
    },
    close: () => (failed ? Promise.resolve() : new Promise((resolve) => {
      stream.end(() => {
        resolve();
      });
    })),
  };
}

/** The number of last lines of stderr that a failed run reports. The CLI writes its message over two lines. */
const KEPT_ERROR_LINES = 3;

/** Remembers the line without color codes and forgets the oldest line when the list is full. */
function keepRecent(lines: string[], line: string): void {
  const clean = line.replace(COLOR_CODES, '').trim();
  if (clean === '') return;
  lines.push(clean);
  if (lines.length > KEPT_ERROR_LINES) lines.shift();
}

/** The color codes that the CLI writes around a warning. */
const COLOR_CODES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** Creates the `AgentRunner` for the Cursor CLI. */
export function createCursorCliRunner(options: CursorCliRunnerOptions): AgentRunner {
  const { ctx } = options;
  const configured = options.command ?? DEFAULT_COMMAND;
  let resolved: string | undefined;
  const find = async (env?: Record<string, string>): Promise<{ command: string; stdout: string }> => {
    const found = await resolveCommand(ctx, resolved ?? configured, env);
    // A busy computer or a CLI that updates itself can answer late. A new try can work, so this is not a permanent problem.
    if (found.result.timedOut) throw ctx.error('transient', `"${found.command} --version" did not answer in time`);
    if (found.result.exitCode !== 0) {
      throw ctx.error('permanent', `"${found.command} --version" failed with exit code ${String(found.result.exitCode)}`, { stderr: (ctx.mask?.(found.result.stderr) ?? found.result.stderr).slice(0, 300) });
    }
    resolved = found.command;
    return { command: found.command, stdout: found.result.stdout };
  };
  return {
    capabilities: CAPABILITIES,
    async version(): Promise<string> {
      return parseVersion((await find()).stdout);
    },
    async run(input, signal): Promise<AgentRunOutcome> {
      // This check comes before the first program, also before the `--version` probe.
      if (input.untrustedCheckout === true) await refuseHooks(ctx, input.cwd);
      const command = resolved ?? (await find({ ...input.env, ...options.extraEnv })).command;
      return runOnce(options, command, input, signal);
    },
  };
}

async function runOnce(options: CursorCliRunnerOptions, command: string, input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
  const { ctx } = options;
  const logFile = join(input.runDir, 'agent.log');
  const prompt = await readFile(input.promptFile, 'utf8');
  const args = buildArgs(input, options.extraArgs === undefined ? {} : { extraArgs: options.extraArgs });
  const parser = new StreamParser();
  const log = await openLog(ctx, logFile);
  const recentErrors: string[] = [];
  const onLine = (line: string, stream: 'stdout' | 'stderr'): void => {
    log.add(line);
    input.onOutput(line);
    if (stream === 'stderr') {
      keepRecent(recentErrors, line);
      return;
    }
    parser.push(line);
    input.onToolState?.(parser.toolRunning());
  };
  let isolation: Isolation | undefined;
  try {
    isolation = await isolateRun(ctx, input, options.authEnv);
    const result = await ctx.exec(command, args, {
      cwd: input.cwd,
      env: { ...input.env, ...isolation.env, ...options.extraEnv },
      input: prompt,
      timeoutMs: input.timeoutMs,
      stallMs: input.stallMs,
      stallPaused: () => parser.toolRunning(),
      signal,
      onLine,
    });
    const decision = decideOutcome(maskFinished({
      summary: parser.summary(),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stalled: result.stalled === true,
      aborted: signal.aborted,
      ...(recentErrors.length === 0 ? {} : { lastErrorLine: recentErrors.join(' ') }),
    }, ctx), { authPatterns: options.authPatterns ?? [], transientPatterns: options.transientPatterns ?? [] });
    if ('error' in decision) throw ctx.error(decision.error.kind, decision.error.message, decision.error.details);
    return { ...decision.outcome, logFile };
  } finally {
    await log.close();
    // A failed removal keeps the result of the run. The next try of the unit removes the folder first.
    await isolation?.remove().catch((error: unknown) => {
      ctx.logger.warn('the folder of the run cannot be removed', { error: error instanceof Error ? error.message : String(error) });
    });
  }
}
