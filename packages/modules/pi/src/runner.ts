import { createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner, ModuleContext } from '@railhand/core-api';
import { agentDirOf, buildArgs, hasToolsFor, usesAgentDir, type PiArgsConfig } from './args.ts';
import { DEFAULT_COMMAND } from './config.ts';
import { piModelsJson } from './models-json.ts';
import { decideOutcome, maskFinished, type OutcomeRules, type StopLimit } from './outcome.ts';
import { PiStreamParser } from './stream.ts';

/** What the runner uses of the module context. */
export type RunnerContext = Pick<ModuleContext, 'exec' | 'error' | 'logger' | 'mask' | 'fs' | 'localModel'>;

/** Options of `createPiRunner`. */
export interface PiRunnerOptions {
  ctx: RunnerContext;
  /** The program to start. Default `pi`. */
  command?: string;
  /** Added to the environment of the run. It wins over `AgentRunInput.env`. */
  extraEnv?: Record<string, string>;
  /** `pi.provider` of the config block. */
  provider?: string;
  /** `pi.authEnv` of the config block. */
  authEnv?: string;
  /** `pi.tools` of the config block. */
  tools?: PiArgsConfig['tools'];
  /** Added at the end of the argument list. */
  extraArgs?: string[];
  /** Added to the built-in rule of a login problem (AC-1313.2). */
  authPatterns?: readonly RegExp[];
  /** Added to the built-in rule of a short problem of the service (AC-1313.2). */
  transientPatterns?: readonly RegExp[];
}

/** The thinking levels of `pi --thinking` (checked with `pi` 1.10.0). */
const EFFORT_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** No web search tool (AC-1310.2). The module reports the cost of cloud runs. */
export const CAPABILITIES: AgentCapabilities = {
  webSearch: false,
  model: true,
  effortLevels: EFFORT_LEVELS,
  skills: { dir: 'skills' },
  costReport: true,
  localModelApis: ['openai-completions'],
};

export const VERSION_TIMEOUT_MS = 20_000;

/** Reads the version number from the output of `pi --version`, for example `1.10.0`. */
export function parseVersion(output: string): string {
  const text = output.trim();
  return /\d+\.\d+\.\d+\S*/.exec(text)?.[0] ?? text;
}

/** A stdout line with a streamed piece. A later `message_end` or `tool_execution_end` line holds the full text (AC-1310.6). */
const STREAM_UPDATE = /^\{"type":"(message_update|tool_execution_update)"/;

/** The number of last lines of stderr that a failed run reports. */
const KEPT_ERROR_LINES = 3;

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

const NO_TARGET = 'pi has a local model in its context, but the run has no local model target. The run is not started';
const NEEDS_MODEL = 'pi needs a model when pi.authEnv is set. Set agent.model or the model of the role';

/** The refusals that come before any file or process (AC-1310.2, AC-1311.3, AC-1312.4, D-101). */
function checkInput(options: PiRunnerOptions, input: AgentRunInput): void {
  const { ctx } = options;
  const noModel = input.model === undefined || input.model === '';
  const allLocal = ctx.localModel !== undefined && ctx.localModel.roles === undefined;
  if ((allLocal && (input.localModel === undefined || noModel)) || (input.localModel !== undefined && noModel)) {
    throw ctx.error('permanent', NO_TARGET);
  }
  if (!hasToolsFor(input.toolProfile)) throw ctx.error('permanent', 'pi has no web search tool');
  if (options.authEnv !== undefined && input.localModel === undefined && noModel) throw ctx.error('permanent', NEEDS_MODEL);
}

/**
 * Makes an empty private `<runDir>/pi-agent` and, for a local model, writes `models.json` (AC-1311.2, AC-1312.1).
 * The agent of an earlier try of the unit can write this path. A link would lead the writes out of the run folder, and `pi`
 * would load old files. So the path is removed first. `rm` removes a link and never its target.
 */
async function prepareAgentDir(options: PiRunnerOptions, input: AgentRunInput): Promise<void> {
  const dir = agentDirOf(input.runDir);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await chmod(dir, 0o700);
  if (input.localModel !== undefined) {
    const file = piModelsJson(input.localModel, input.model ?? '');
    await options.ctx.fs.writeFileAtomic(join(dir, 'models.json'), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  }
}

/** True when `<runDir>/skills` holds at least one folder with a `SKILL.md` (AC-1310.1). */
async function hasSkills(runDir: string): Promise<boolean> {
  try {
    const entries = await readdir(join(runDir, 'skills'), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && (await readdir(join(runDir, 'skills', entry.name))).includes('SKILL.md')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/** The limit that the last event passed, or `undefined` (AC-1314). A local run has no cost limit. */
function limitOf(parser: PiStreamParser, input: AgentRunInput): StopLimit | undefined {
  const summary = parser.summary();
  if (summary.turnStarts > summary.turns && summary.turns >= input.maxTurns) return { kind: 'turns', maxTurns: input.maxTurns };
  if (input.localModel === undefined && summary.costUsd > input.maxCostUsd) return { kind: 'cost', maxCostUsd: input.maxCostUsd };
  return undefined;
}

/** Creates the `AgentRunner` for the `pi` CLI. */
export function createPiRunner(options: PiRunnerOptions): AgentRunner {
  const { ctx } = options;
  const command = options.command ?? DEFAULT_COMMAND;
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

async function runOnce(options: PiRunnerOptions, command: string, input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
  const { ctx } = options;
  checkInput(options, input);
  const config: PiArgsConfig = {
    ...(options.provider === undefined ? {} : { provider: options.provider }),
    ...(options.authEnv === undefined ? {} : { authEnv: options.authEnv }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    ...(options.extraArgs === undefined ? {} : { extraArgs: options.extraArgs }),
    hasSkills: await hasSkills(input.runDir),
  };
  if (usesAgentDir(input, config)) await prepareAgentDir(options, input);
  const logFile = join(input.runDir, 'agent.log');
  const prompt = await readFile(input.promptFile, 'utf8');
  const args = buildArgs(input, config, process.platform);
  const parser = new PiStreamParser();
  const log = await openLog(ctx, logFile);
  const recentErrors: string[] = [];
  const stopEarly = new AbortController();
  let limit: StopLimit | undefined;
  const onLine = (line: string, stream: 'stdout' | 'stderr'): void => {
    if (stream === 'stderr' || !STREAM_UPDATE.test(line)) log.add(line);
    input.onOutput(line);
    if (stream === 'stderr') {
      keepRecent(recentErrors, line);
      return;
    }
    parser.push(line);
    input.onToolState?.(parser.toolRunning());
    limit ??= limitOf(parser, input);
    if (limit !== undefined) stopEarly.abort();
  };
  try {
    const result = await ctx.exec(command, args, {
      cwd: input.cwd,
      env: { ...input.env, ...options.extraEnv },
      input: prompt,
      timeoutMs: input.timeoutMs,
      stallMs: input.stallMs,
      stallPaused: () => parser.toolRunning(),
      signal: AbortSignal.any([signal, stopEarly.signal]),
      onLine,
    });
    const rules: OutcomeRules = { authPatterns: options.authPatterns ?? [], transientPatterns: options.transientPatterns ?? [] };
    const decision = decideOutcome(maskFinished({
      summary: parser.summary(),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stalled: result.stalled === true,
      aborted: signal.aborted,
      local: input.localModel !== undefined,
      ...(limit === undefined ? {} : { limit }),
      ...(recentErrors.length === 0 ? {} : { lastErrorLine: recentErrors.join(' ') }),
    }, ctx), rules);
    if ('error' in decision) throw ctx.error(decision.error.kind, decision.error.message, decision.error.details);
    return { ...decision.outcome, logFile };
  } finally {
    await log.close();
  }
}
