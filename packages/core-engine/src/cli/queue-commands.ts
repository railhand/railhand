import { resolve } from 'node:path';
import type { Orchestrator } from '../engine/orchestrator.ts';
import { isFile } from '../engine/requests.ts';
import { expandHome } from '../platform/paths.ts';
import { cloneRootOf, ensureWorkDir } from '../work/layout.ts';
import { dispatchCommand, QUEUED_MESSAGE } from '../work/requests.ts';
import { runOnce } from '../serve/run-once.ts';
import type { CliContext, Handler } from './context.ts';
import { prepareOrReport, userOf, withRuntime } from './runtime.ts';
import type { Runtime } from './runtime.ts';

/** The commands that wait in `requests/` while another process holds the lock (AC-802.3). */
export type QueuedName = 'check' | 'start' | 'review' | 'resume' | 'cancel' | 'cleanup' | 'knowledge refresh' | 'knowledge clear';

/** The commands that can start an agent run in their own process. A tick or the knowledge step runs it, so they probe the local server first (AC-218.9). */
const AGENT_COMMANDS: ReadonlySet<QueuedName> = new Set<QueuedName>(['check', 'start', 'resume', 'cancel', 'knowledge refresh']);

/** `start <file>` only copies the file to the inbox and runs no tick (FR-302), so it needs no probe. */
async function mayStartAgent(name: QueuedName, args: string[]): Promise<boolean> {
  if (!AGENT_COMMANDS.has(name)) return false;
  return name !== 'start' || !(await isFile(args[0] ?? ''));
}

/**
 * One pass of ticks until no unit runs: what a command does when no `serve` process holds the lock.
 * With `issue` the pass and the cleanup handle only that story.
 */
function pass(ctx: CliContext, runtime: Runtime, issue?: string): Promise<number> {
  const limit = issue === undefined ? {} : { issue };
  return runOnce({ orch: runtime.orch, signals: ctx.proc, io: ctx.io, logger: runtime.logger, ...limit, cleanup: () => runtime.orch.cleanup(issue) });
}

async function cleanStories(ctx: CliContext, runtime: Runtime, key: string | undefined): Promise<number> {
  const report = await runtime.orch.cleanStories(key, userOf(ctx, runtime.config));
  for (const line of report.lines) ctx.io.out(line);
  return report.failed ? 1 : 0;
}

/** Does the work of a queued command in this process. `signal` aborts at SIGINT or SIGTERM. */
async function act(ctx: CliContext, runtime: Runtime, name: QueuedName, args: string[], signal: AbortSignal): Promise<number> {
  const orch: Orchestrator = runtime.orch;
  const [first = ''] = args;
  switch (name) {
    case 'check':
      return pass(ctx, runtime);
    case 'start':
      ctx.io.out(await orch.start(first));
      return orch.pendingStarts.length > 0 ? pass(ctx, runtime) : 0;
    case 'review':
      ctx.io.out(await orch.review(first));
      return 0;
    case 'resume':
    case 'cancel':
      // `--issue` is for a runner that has the folder of one story only, like a job of the GitHub Actions example.
      ctx.io.out(await orch.signal(name, first, ctx.flags.issue));
      return pass(ctx, runtime, ctx.flags.issue);
    case 'cleanup':
      return cleanStories(ctx, runtime, args[0]);
    case 'knowledge refresh':
    case 'knowledge clear':
      return orch.knowledge([name.slice('knowledge '.length), ...args], ctx.io, signal);
  }
}

/**
 * The argument of `start` as the request file keeps it. It can be a file, and `serve` reads the request later, maybe from another
 * current folder. So `~` is replaced (a shell of Windows keeps it, AC-806.5) and a file gets its full path. A key stays as it is.
 */
async function startArgument(ctx: CliContext, word: string): Promise<string> {
  const path = expandHome(word, { platform: ctx.platform, home: ctx.home });
  return (await isFile(path)) ? resolve(path) : path;
}

/**
 * The handler of a command that changes state (AC-802.3). WHEN a process holds the lock it saves a request file, prints the
 * queued message and exits 0. Else it takes the lock, boots the orchestrator, acts, and releases the lock.
 */
export function queuedHandler(name: QueuedName): Handler {
  return async (ctx, words) => {
    const args = name === 'start' ? await Promise.all(words.map((word) => startArgument(ctx, word))) : words;
    const prepared = await prepareOrReport(ctx);
    if (prepared === undefined) return 2;
    const { config } = prepared.loaded;
    await ensureWorkDir(config.workDir, cloneRootOf(config.repositories.roots, config.workDir));
    const outcome = await dispatchCommand({
      workDir: config.workDir,
      command: name,
      args,
      user: userOf(ctx, config),
      clock: ctx.clock,
      pid: ctx.pid,
      ...(ctx.isAlive === undefined ? {} : { isAlive: ctx.isAlive }),
      act: async ({ staleFrom }) => withRuntime(ctx, { command: 'run-once', logToOutput: false, localModel: await mayStartAgent(name, args), ...(staleFrom === undefined ? {} : { staleFrom }) }, (runtime, _prepared, signal) => act(ctx, runtime, name, args, signal)),
    });
    if (outcome.outcome === 'queued') {
      ctx.io.out(QUEUED_MESSAGE);
      return 0;
    }
    return outcome.result;
  };
}
