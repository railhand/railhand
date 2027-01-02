import { createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner, ModuleContext, ToolProfile } from '@railhand/core-api';
import { buildArgs, processCwd, SETTINGS_CONTENT, SETTINGS_FILE } from './args.ts';
import { localModelEnv } from './local-model.ts';
import { decideOutcome, maskFinished, type OutcomeRules } from './outcome.ts';
import { shellEnv } from './shell.ts';
import { listRunSkills, missingSkills, SKILLS_DIR } from './skills.ts';
import { StreamParser } from './stream.ts';

/** What the runner uses of the module context. */
export type RunnerContext = Pick<ModuleContext, 'exec' | 'error' | 'logger' | 'mask' | 'localModel'>;

/** Options of `createClaudeCodeRunner` (FR-1306). `ctx` is an addition to the spec signature, the runner needs `exec`. */
export interface ClaudeCodeRunnerOptions {
  ctx: RunnerContext;
  /** The program to start. Default `claude`. */
  command?: string;
  /** Added to the environment of the run. It wins over `AgentRunInput.env`. */
  extraEnv?: Record<string, string>;
  /** Added at the end of the argument list. */
  extraArgs?: string[];
  /** Replaces the allowed tools of a tool profile. */
  allowedTools?: Partial<Record<ToolProfile, string[]>>;
  /** Added to the built-in texts of a login problem (AC-1308.2). */
  authPatterns?: readonly RegExp[];
  /** Added to the built-in rule of a short problem of the service (AC-1308.2). */
  transientPatterns?: readonly RegExp[];
}

/** The values of `claude --effort` (found with the CLI 2.1.331). The CLI only warns about another value, so the engine checks it at the start (AC-604.6). */
const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const CAPABILITIES: AgentCapabilities = {
  webSearch: true,
  model: true,
  effortLevels: EFFORT_LEVELS,
  skills: { dir: SKILLS_DIR },
  costReport: true,
  localModelApis: ['anthropic-messages'],
};

export const VERSION_TIMEOUT_MS = 20_000;

/** Reads the version number from the output of `claude --version`, for example `2.1.0 (Claude Code)`. */
export function parseVersion(output: string): string {
  const text = output.trim();
  return /\d+\.\d+\.\d+\S*/.exec(text)?.[0] ?? text;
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

/** Creates the `AgentRunner` for the Claude Code CLI. Another module can wrap it (FR-1306). */
export function createClaudeCodeRunner(options: ClaudeCodeRunnerOptions): AgentRunner {
  const { ctx } = options;
  const command = options.command ?? 'claude';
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

const NO_TARGET = 'claude-code has a local model in its context, but the run has no local model target. The run is not started';

/** A module with an all-local model in its context never starts a run that has no target. A local run also always needs a model (AC-1309.4, D-101). */
function checkTarget(ctx: RunnerContext, input: AgentRunInput): void {
  const noModel = input.model === undefined || input.model === '';
  const allLocal = ctx.localModel !== undefined && ctx.localModel.roles === undefined;
  if ((allLocal && (input.localModel === undefined || noModel)) || (input.localModel !== undefined && noModel)) {
    throw ctx.error('permanent', NO_TARGET);
  }
}

/** The environment of the run: the input, the shell variables and the extra environment, and for a local run the local server in place of the cloud credentials (AC-1309.1). */
function envOf(options: ClaudeCodeRunnerOptions, input: AgentRunInput): Record<string, string> {
  const env = { ...input.env, ...shellEnv(), ...options.extraEnv };
  return input.localModel === undefined ? env : localModelEnv({ ...input, env });
}

async function runOnce(options: ClaudeCodeRunnerOptions, command: string, input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
  const { ctx } = options;
  checkTarget(ctx, input);
  const logFile = join(input.runDir, 'agent.log');
  const expectedSkills = await listRunSkills(input.runDir);
  await writeFile(join(input.runDir, SETTINGS_FILE), SETTINGS_CONTENT);
  const prompt = await readFile(input.promptFile, 'utf8');
  const args = buildArgs(input, { ...(options.allowedTools === undefined ? {} : { allowedTools: options.allowedTools }), ...(options.extraArgs === undefined ? {} : { extraArgs: options.extraArgs }) });
  const parser = new StreamParser();
  const log = await openLog(ctx, logFile);
  const recentErrors: string[] = [];
  const stopEarly = new AbortController();
  const onLine = (line: string, stream: 'stdout' | 'stderr'): void => {
    log.add(line);
    input.onOutput(line);
    if (stream === 'stderr') {
      keepRecent(recentErrors, line);
      return;
    }
    parser.push(line);
    input.onToolState?.(parser.toolRunning());
    const summary = parser.summary();
    if (summary.waiting !== undefined || (summary.skills !== undefined && missingSkills(expectedSkills, summary.skills).length > 0)) stopEarly.abort();
  };
  try {
    const result = await ctx.exec(command, args, {
      cwd: processCwd(input),
      env: envOf(options, input),
      input: prompt,
      timeoutMs: input.timeoutMs,
      stallMs: input.stallMs,
      stallPaused: () => parser.toolRunning(),
      signal: AbortSignal.any([signal, stopEarly.signal]),
      onLine,
    });
    const decision = decideOutcome(maskFinished({
      summary: parser.summary(),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stalled: result.stalled === true,
      aborted: signal.aborted,
      expectedSkills,
      ...(recentErrors.length === 0 ? {} : { lastErrorLine: recentErrors.join(' ') }),
    }, ctx), { authPatterns: options.authPatterns ?? [], transientPatterns: options.transientPatterns ?? [] } satisfies OutcomeRules);
    const local = input.localModel !== undefined;
    if ('error' in decision) throw ctx.error(decision.error.kind, decision.error.message, local ? { ...decision.error.details, costUsd: 0 } : decision.error.details);
    return { ...decision.outcome, ...(local ? { costUsd: 0 } : {}), logFile };
  } finally {
    await log.close();
  }
}
