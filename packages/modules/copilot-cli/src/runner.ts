import { createWriteStream } from 'node:fs';
import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner, ModuleContext, ToolProfile } from '@railhand/core-api';
import { buildArgs, SKILLS_DIR, skillsEnv } from './args.ts';
import { isolateRun, type Isolation } from './isolation.ts';
import { decideOutcome, maskFinished, REFUSAL_PATTERN } from './outcome.ts';
import { StreamParser } from './stream.ts';
import { readUsage, removeUsage } from './usage.ts';

/** What the runner uses of the module context. */
export type RunnerContext = Pick<ModuleContext, 'exec' | 'error' | 'logger' | 'mask' | 'paths' | 'dataDir'>;

/** Options of `createCopilotRunner`. */
export interface CopilotRunnerOptions {
  ctx: RunnerContext;
  /** The program to start. Default `copilot`. */
  command?: string;
  /** Added to the environment of the run. It wins over `AgentRunInput.env`. */
  extraEnv?: Record<string, string>;
  /** Added at the end of the argument list. */
  extraArgs?: string[];
  /** Replaces the flags of a tool profile. */
  toolFlags?: Partial<Record<ToolProfile, string[]>>;
  /** Added to the built-in texts of a login problem (AC-1308.2). */
  authPatterns?: readonly RegExp[];
  /** Added to the built-in texts of a short problem of the service (AC-1308.2). */
  transientPatterns?: readonly RegExp[];
}

/** The values of `copilot --reasoning-effort` (CLI 1.0.115). Which of them a model accepts depends on the model, and the CLI refuses the others. */
const EFFORT_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** Cost report from the usage file (D-12, AC-1304.6), no web search. Skills come from `COPILOT_SKILLS_DIRS` (D-13). */
const CAPABILITIES: AgentCapabilities = {
  webSearch: false,
  model: true,
  effortLevels: EFFORT_LEVELS,
  skills: { dir: SKILLS_DIR },
  costReport: true,
};

export const VERSION_TIMEOUT_MS = 20_000;

/** Reads the version number from the output of `copilot --version`, for example `GitHub Copilot CLI 1.1.3.`. */
export function parseVersion(output: string): string {
  const text = output.trim();
  return /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.exec(text)?.[0] ?? text;
}

/** The number of last lines of stderr that a failed run reports. A CLI can write its message over more than one line. */
const KEPT_ERROR_LINES = 3;

/** Remembers the trimmed line and forgets the oldest line when the list is full. */
function keepRecent(lines: string[], line: string): void {
  const clean = line.trim();
  if (clean === '') return;
  lines.push(clean);
  if (lines.length > KEPT_ERROR_LINES) lines.shift();
}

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

/** True for a regular file at the path. The agent can write the run folder, so a link does not count. */
async function isFile(path: string): Promise<boolean> {
  return lstat(path).then((stats) => stats.isFile(), () => false);
}

/** Creates the `AgentRunner` for the GitHub Copilot CLI. */
export function createCopilotRunner(options: CopilotRunnerOptions): AgentRunner {
  const { ctx } = options;
  const command = options.command ?? 'copilot';
  return {
    capabilities: CAPABILITIES,
    async version(): Promise<string> {
      const result = await ctx.exec(command, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
      if (result.exitCode !== 0) throw ctx.error('permanent', `"${command} --version" failed with exit code ${String(result.exitCode)}`, { stderr: (ctx.mask?.(result.stderr) ?? result.stderr).slice(0, 300) });
      return parseVersion(result.stdout);
    },
    run: (input, signal) => runOnce(options, command, input, signal),
  };
}

async function runOnce(options: CopilotRunnerOptions, command: string, input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
  const { ctx } = options;
  const logFile = join(input.runDir, 'agent.log');
  const args = buildArgs(input, { ...(options.extraArgs === undefined ? {} : { extraArgs: options.extraArgs }), ...(options.toolFlags === undefined ? {} : { toolFlags: options.toolFlags }) });
  const parser = new StreamParser();
  // A new try uses the same run folder. A usage file of an earlier try would give its cost to this run.
  await removeUsage(input.runDir);
  const log = await openLog(ctx, logFile);
  const recentErrors: string[] = [];
  let refusal: string | undefined;
  const stopEarly = new AbortController();
  const onLine = (line: string, stream: 'stdout' | 'stderr'): void => {
    log.add(line);
    input.onOutput(line);
    if (stream === 'stderr') {
      keepRecent(recentErrors, line);
      if (REFUSAL_PATTERN.test(line)) refusal ??= line.trim();
      return;
    }
    parser.push(line);
    input.onToolState?.(parser.toolRunning());
    if (parser.summary().waiting !== undefined) stopEarly.abort();
  };
  let isolation: Isolation | undefined;
  try {
    isolation = await isolateRun(ctx, input);
    const result = await ctx.exec(command, args, {
      cwd: isolation.cwd,
      env: { ...input.env, ...isolation.env, ...skillsEnv(input.runDir), ...options.extraEnv },
      timeoutMs: input.timeoutMs,
      stallMs: input.stallMs,
      stallPaused: () => parser.toolRunning(),
      signal: AbortSignal.any([signal, stopEarly.signal]),
      onLine,
    });
    const usage = await readUsage(input.runDir);
    if (usage.warning !== undefined) log.add(usage.warning);
    const cost = usage.costUsd === undefined ? {} : { costUsd: usage.costUsd };
    const decision = decideOutcome(maskFinished({
      summary: parser.summary(),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stalled: result.stalled === true,
      aborted: signal.aborted,
      wroteResult: await isFile(join(input.runDir, 'result.json')),
      ...(recentErrors.length === 0 ? {} : { lastErrorLine: recentErrors.join(' ') }),
      ...(refusal === undefined ? {} : { refusal }),
    }, ctx), { authPatterns: options.authPatterns ?? [], transientPatterns: options.transientPatterns ?? [] });
    if ('error' in decision) throw ctx.error(decision.error.kind, decision.error.message, { ...decision.error.details, ...cost });
    return { ...decision.outcome, ...cost, logFile };
  } finally {
    await log.close();
    // The read-only guard of the engine refuses a new file in the run folder. A failed removal keeps the result of the run, and the guard then names the file.
    await removeUsage(input.runDir).catch(() => undefined);
    // A failed removal keeps the result of the run. The next try of the unit removes the folder first.
    await isolation?.remove().catch((error: unknown) => {
      ctx.logger.warn('the config folder of the run cannot be removed', { error: error instanceof Error ? error.message : String(error) });
    });
  }
}
