import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '../config/types.ts';
import type { PreparedStart } from '../plugins/start.ts';
import type { Orchestrator } from '../engine/orchestrator.ts';
import type { Logger } from '../log/logger.ts';
import { pollSecondsOf } from '../serve/health.ts';
import { runServe } from '../serve/loop.ts';
import { runOnce } from '../serve/run-once.ts';
import { runSetup, SETUP_NEEDS_WEB } from '../serve/setup.ts';
import { liveWebOf, webHookOf } from '../serve/web.ts';
import { webBlock } from '../plugins/selection.ts';
import { cloneRootOf, ensureWorkDir } from '../work/layout.ts';
import { acquireLock, EXIT_LOCK_HELD, lockHeldMessage } from '../work/lock.ts';
import type { Lock } from '../work/lock.ts';
import { runRetention } from '../work/retention.ts';
import type { CliContext, Handler } from './context.ts';
import { bootRuntime, checkStart, prepareOrReport } from './runtime.ts';
import type { BootOptions, Runtime } from './runtime.ts';
import { withStopSignal } from './stop-signal.ts';

/** The retention of AC-810.1. It logs what it removed. */
export function retentionOf(config: Config, orch: Orchestrator, ctx: CliContext, logger: Logger): () => Promise<void> {
  return async () => {
    const result = await runRetention({ workDir: config.workDir, retentionDays: config.logs.retentionDays, clock: ctx.clock, loadRecord: (key) => orch.engine.adapters.state.load(key) });
    if (result.stories.length + result.requests + result.processLogLines > 0) logger.info('Retention removed old data', { ...result });
  };
}

interface Staged {
  config: Config;
  prepared: PreparedStart;
  /** Missing in a dry run, which writes nothing. */
  lock: Lock | undefined;
  /** The folder that `--fresh-work-dir` made. It is deleted after the run (AC-809.3). */
  fresh?: string;
}

/** What `stageOf` does besides the checks. */
interface StageOptions {
  takeLock: boolean;
  /** `--fresh-work-dir`: use a new empty folder under the temp folder as `workDir` (AC-809.3). */
  fresh?: boolean;
}

/** Prepares the config, checks the start and takes the lock of the work folder (AC-802.1). Returns an exit code on a problem. */
async function stageOf(ctx: CliContext, options: StageOptions): Promise<Staged | number> {
  const prepared = await prepareOrReport(ctx);
  if (prepared === undefined) return 2;
  const checked = checkStart(ctx, prepared);
  if ('code' in checked) return checked.code;
  const fresh = options.fresh === true ? await mkdtemp(join(ctx.tmpDir, 'railhand-')) : undefined;
  const config = fresh === undefined ? checked.config : { ...checked.config, workDir: fresh };
  try {
    await ensureWorkDir(config.workDir, cloneRootOf(config.repositories.roots, config.workDir));
    if (!options.takeLock) return { config, prepared, lock: undefined, ...(fresh === undefined ? {} : { fresh }) };
    const lock = await acquireLock(config.workDir, ctx.pid, ctx.clock, ctx.isAlive);
    if ('heldBy' in lock) {
      ctx.io.err(lockHeldMessage(lock.heldBy));
      await removeFresh(fresh);
      return EXIT_LOCK_HELD;
    }
    return { config, prepared, lock, ...(fresh === undefined ? {} : { fresh }) };
  } catch (error) {
    await removeFresh(fresh);
    throw error;
  }
}

/** Deletes the folder of `--fresh-work-dir`. It never touches another folder. */
async function removeFresh(fresh: string | undefined): Promise<void> {
  if (fresh !== undefined) await rm(fresh, { recursive: true, force: true });
}

async function startRecorded(runtime: Runtime, ctx: CliContext, lock: Lock | undefined): Promise<void> {
  if (lock?.staleFrom !== undefined) await runtime.orch.recordStaleLock(lock.staleFrom);
  runtime.orch.installCrashHandlers(ctx.proc);
}

/**
 * Boots the runtime and runs `after`, the first writes of the start, while SIGINT and SIGTERM stop the programs and calls of the
 * modules. Without a handler a signal during the start ends Node.js at once, and the lock and the programs stay (AC-807.3).
 * After a signal it stops the runtime and gives the exit code of AC-801.2.
 */
async function startStoppable(ctx: CliContext, stage: Staged, options: BootOptions, after: (runtime: Runtime) => Promise<void> = () => Promise.resolve()): Promise<Runtime | { code: number }> {
  const booted: { runtime?: Runtime } = {};
  let code: number | undefined;
  try {
    code = await withStopSignal(ctx.proc, async (signal) => {
      try {
        const runtime = await bootRuntime(ctx, stage.prepared, stage.config, { ...options, signal });
        if ('code' in runtime) return runtime.code;
        booted.runtime = runtime;
        if (!signal.aborted) await after(runtime);
      } catch (error) {
        // A call that the signal stopped can fail, and that is not a problem of the start.
        if (!signal.aborted) throw error;
      }
      return 0;
    });
    return code === 0 && booted.runtime !== undefined ? booted.runtime : { code };
  } finally {
    // The runtime is not given to the caller, so it is stopped here.
    if (code !== 0) await booted.runtime?.orch.stop();
  }
}

/**
 * `railhand serve --setup` (FR-815). The same steps as `serve` up to the module checks, but a failed `check()` is a warning.
 * Then only the web page runs, until a stop signal. A stale lock is taken over without a crash record and a notification,
 * because setup mode sends nothing.
 */
async function setupHandler(ctx: CliContext): Promise<number> {
  const stage = await stageOf(ctx, { takeLock: true });
  if (typeof stage === 'number') return stage;
  const { lock } = stage;
  if (lock === undefined) return 2;
  try {
    const block = webBlock(stage.config);
    if (block === undefined) {
      ctx.io.err(SETUP_NEEDS_WEB);
      return 2;
    }
    const runtime = await startStoppable(ctx, stage, { command: 'serve', logToOutput: true, setup: true });
    if ('code' in runtime) return runtime.code;
    try {
      const adapters = ctx.orchestrator?.adapters ?? runtime.started.live.flatMap((module) => module.instance.adapters);
      const live = liveWebOf(block, adapters);
      const web = 'problem' in live ? undefined : webHookOf({
        config: stage.config,
        adapters,
        orch: runtime.orch,
        logger: runtime.logger,
        moduleChecks: runtime.started.checks.map((check) => ({ module: check.moduleId, ok: check.ok, message: check.message })),
        settings: { live: runtime.started.live, loaded: stage.prepared.loaded, recheck: stage.prepared.recheck },
        setupMode: true,
      });
      if (web === undefined) {
        if ('problem' in live) ctx.io.err(live.problem);
        ctx.io.err(SETUP_NEEDS_WEB);
        return 2;
      }
      return await runSetup({ web, signals: ctx.proc, out: (text) => { ctx.io.out(text); }, err: (text) => { ctx.io.err(text); } });
    } finally {
      await runtime.orch.stop();
    }
  } finally {
    await lock.release();
  }
}

/** Builds the web page hook and runs the loop of `serve`. `onStopCut` tells that the stop took too long. */
function serveLoop(ctx: CliContext, stage: Staged, runtime: Runtime, lock: Lock, onStopCut: () => void): Promise<number> {
  if (runtime.orch.killSwitch) runtime.logger.warn('The kill switch is on. No unit starts and running units are stopped.');
  const web = webHookOf({
    config: stage.config,
    adapters: ctx.orchestrator?.adapters ?? runtime.started.live.flatMap((module) => module.instance.adapters),
    orch: runtime.orch,
    logger: runtime.logger,
    moduleChecks: runtime.started.checks.map((check) => ({ module: check.moduleId, ok: check.ok, message: check.message })),
    settings: { live: runtime.started.live, loaded: stage.prepared.loaded, recheck: stage.prepared.recheck },
  });
  return runServe({
    orch: runtime.orch,
    lock,
    clock: ctx.clock,
    workDir: stage.config.workDir,
    pollSeconds: pollSecondsOf(stage.config),
    signals: ctx.proc,
    logger: runtime.logger,
    retention: retentionOf(stage.config, runtime.orch, ctx, runtime.logger),
    cleanup: () => runtime.orch.cleanup(),
    ...(web === undefined ? {} : { web }),
    onStopCut,
  });
}

/**
 * `railhand serve` (FR-807). Order: config, start checks, lock, modules with their `check()` (a failure is exit code 2), the
 * crash record of a stale lock, then the loop. The lock is released at the end, also after an error.
 * With `--setup` only the web page runs (FR-815).
 */
export const serveHandler: Handler = async (ctx) => {
  if (ctx.flags.setup) return await setupHandler(ctx);
  const stage = await stageOf(ctx, { takeLock: true });
  if (typeof stage === 'number') return stage;
  const { lock } = stage;
  if (lock === undefined) return 2;
  const stop = { cut: false };
  let code: number;
  try {
    const runtime = await startStoppable(ctx, stage, { command: 'serve', logToOutput: true, localModel: true }, (started) => startRecorded(started, ctx, lock));
    if ('code' in runtime) return runtime.code;
    try {
      code = await serveLoop(ctx, stage, runtime, lock, () => { stop.cut = true; });
    } finally {
      // After a cut, `stop()` would wait for the same work again, and it has no time limit.
      if (!stop.cut) await runtime.orch.stop();
    }
  } finally {
    await lock.release();
  }
  // The work that did not stop keeps Node.js alive, so the process must be ended here (AC-807.3).
  if (stop.cut) ctx.proc.exit(code);
  return code;
};

/**
 * `railhand run-once [--issue KEY] [--dry-run] [--list-due [--json]] [--fresh-work-dir]` (FR-809).
 * `--list-due` takes no lock, boots in dry mode and keeps the output clean for `--json`. `--fresh-work-dir` runs in a new temp
 * folder that is deleted at the end, also after an error or a stop signal.
 */
export const runOnceHandler: Handler = async (ctx) => {
  const listing = ctx.flags.listDue;
  if (ctx.flags.json && !listing) {
    ctx.io.err('--json is only for run-once --list-due');
    return 2;
  }
  const dry = ctx.flags.dryRun || listing;
  const stage = await stageOf(ctx, { takeLock: !dry, fresh: ctx.flags.freshWorkDir });
  if (typeof stage === 'number') return stage;
  const { lock } = stage;
  try {
    const record = dry ? undefined : (started: Runtime): Promise<void> => startRecorded(started, ctx, lock);
    const runtime = await startStoppable(ctx, stage, { command: 'run-once', logToOutput: !listing, dryRun: dry, localModel: true }, record);
    if ('code' in runtime) return runtime.code;
    try {
      return await runOnce({
        orch: runtime.orch,
        signals: ctx.proc,
        io: ctx.io,
        logger: runtime.logger,
        dryRun: dry,
        listDue: listing,
        json: ctx.flags.json,
        ...(ctx.flags.issue === undefined ? {} : { issue: ctx.flags.issue }),
        retention: retentionOf(stage.config, runtime.orch, ctx, runtime.logger),
        // The folder of `--fresh-work-dir` is deleted after the run, so there is nothing to clean.
        ...(stage.fresh === undefined ? { cleanup: () => runtime.orch.cleanup(ctx.flags.issue) } : {}),
      });
    } finally {
      await runtime.orch.stop();
    }
  } finally {
    await lock?.release();
    await removeFresh(stage.fresh);
  }
};
