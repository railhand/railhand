import { createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner, ModuleContext } from '@railhand/core-api';
import { buildArgs } from './args.ts';
import { parseVersion, resolveCommand } from './command.ts';
import { DEFAULT_COMMAND } from './config.ts';
import { decideOutcome } from './outcome.ts';
import { StreamParser } from './stream.ts';

/** What the runner uses of the module context. */
export type RunnerContext = Pick<ModuleContext, 'exec' | 'error' | 'logger'>;

/** Options of `createCursorCliRunner`. */
export interface CursorCliRunnerOptions {
  ctx: RunnerContext;
  /** The program to start. Default `agent`, with `cursor-agent` as fallback. */
  command?: string;
  /** Added to the environment of the run. It wins over `AgentRunInput.env`. */
  extraEnv?: Record<string, string>;
  /** Added at the end of the argument list. */
  extraArgs?: string[];
}

/** No `skills` (D-13) and no `costReport` (D-12). The module has no web search tool of its own. */
export const CAPABILITIES: AgentCapabilities = {
  webSearch: false,
  sessionResume: true,
  model: true,
  skills: false,
  costReport: false,
};

/** Opens `agent.log` and appends each line at once, so a run that is killed keeps its log. */
async function openLog(ctx: RunnerContext, path: string): Promise<{ add(line: string): void; close(): Promise<void> }> {
  await writeFile(path, '');
  const stream = createWriteStream(path, { flags: 'a' });
  stream.on('error', (error) => {
    ctx.logger.warn('agent.log cannot be written', { error: error.message });
  });
  return {
    add: (line) => {
      stream.write(`${line}\n`);
    },
    close: () => new Promise((resolve) => {
      stream.end(() => {
        resolve();
      });
    }),
  };
}

/** Creates the `AgentRunner` for the Cursor CLI. */
export function createCursorCliRunner(options: CursorCliRunnerOptions): AgentRunner {
  const { ctx } = options;
  const configured = options.command ?? DEFAULT_COMMAND;
  let resolved: string | undefined;
  const find = async (env?: Record<string, string>): Promise<{ command: string; stdout: string }> => {
    const found = await resolveCommand(ctx, resolved ?? configured, env);
    if (found.result.exitCode !== 0) {
      throw ctx.error('permanent', `"${found.command} --version" failed with exit code ${String(found.result.exitCode)}`, { stderr: found.result.stderr.slice(0, 300) });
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
  let lastError: string | undefined;
  const onLine = (line: string, stream: 'stdout' | 'stderr'): void => {
    log.add(line);
    input.onOutput(line);
    if (stream === 'stderr') lastError = line;
    else parser.push(line);
  };
  try {
    const result = await ctx.exec(command, args, {
      cwd: input.cwd,
      env: { ...input.env, ...options.extraEnv },
      input: prompt,
      timeoutMs: input.timeoutMs,
      stallMs: input.stallMs,
      signal,
      onLine,
    });
    const decision = decideOutcome({
      summary: parser.summary(),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stalled: result.stalled === true,
      aborted: signal.aborted,
      ...(lastError === undefined ? {} : { lastErrorLine: lastError }),
    });
    if ('error' in decision) throw ctx.error(decision.error.kind, decision.error.message, decision.error.details);
    return { ...decision.outcome, logFile };
  } finally {
    await log.close();
  }
}
