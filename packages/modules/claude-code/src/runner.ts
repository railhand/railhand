import { createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentCapabilities, AgentRunInput, AgentRunOutcome, AgentRunner, ModuleContext, ToolProfile } from '@railhand/core-api';
import { buildArgs, processCwd, SETTINGS_CONTENT, SETTINGS_FILE } from './args.ts';
import { decideOutcome, type OutcomeRules } from './outcome.ts';
import { listRunSkills, missingSkills, SKILLS_DIR } from './skills.ts';
import { StreamParser } from './stream.ts';

/** What the runner uses of the module context. */
export type RunnerContext = Pick<ModuleContext, 'exec' | 'error' | 'logger'>;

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

/** Creates the `AgentRunner` for the Claude Code CLI. Another module can wrap it (FR-1306). */
export function createClaudeCodeRunner(options: ClaudeCodeRunnerOptions): AgentRunner {
  const { ctx } = options;
  const command = options.command ?? 'claude';
  return {
    capabilities: CAPABILITIES,
    async version(): Promise<string> {
      const result = await ctx.exec(command, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
      if (result.exitCode !== 0) throw ctx.error('permanent', `"${command} --version" failed with exit code ${String(result.exitCode)}`, { stderr: result.stderr.slice(0, 300) });
      return parseVersion(result.stdout);
    },
    run: (input, signal) => runOnce(options, command, input, signal),
  };
}

async function runOnce(options: ClaudeCodeRunnerOptions, command: string, input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome> {
  const { ctx } = options;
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
    const summary = parser.summary();
    if (summary.waiting !== undefined || (summary.skills !== undefined && missingSkills(expectedSkills, summary.skills).length > 0)) stopEarly.abort();
  };
  try {
    const result = await ctx.exec(command, args, {
      cwd: processCwd(input),
      env: { ...input.env, ...options.extraEnv },
      input: prompt,
      timeoutMs: input.timeoutMs,
      stallMs: input.stallMs,
      signal: AbortSignal.any([signal, stopEarly.signal]),
      onLine,
    });
    const decision = decideOutcome({
      summary: parser.summary(),
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      stalled: result.stalled === true,
      aborted: signal.aborted,
      expectedSkills,
      ...(recentErrors.length === 0 ? {} : { lastErrorLine: recentErrors.join(' ') }),
    }, { authPatterns: options.authPatterns ?? [], transientPatterns: options.transientPatterns ?? [] } satisfies OutcomeRules);
    if ('error' in decision) throw ctx.error(decision.error.kind, decision.error.message, decision.error.details);
    return { ...decision.outcome, logFile };
  } finally {
    await log.close();
  }
}
