import { OrchError, errorMessage } from '@railhand/core-api';
import type { HttpInit, ModuleContext } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import { createOrchestrator } from '../engine/orchestrator.ts';
import type { Orchestrator } from '../engine/orchestrator.ts';
import { prepareEngineConfig } from '../engine/config-defaults.ts';
import { createLogger } from '../log/logger.ts';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/mask.ts';
import { startLocalModel } from '../local-model/start.ts';
import type { LocalModelProbe } from '../local-model/probe.ts';
import { createModuleContext } from '../platform/module-context.ts';
import type { PreparedStart } from '../plugins/start.ts';
import { startChecks } from '../plugins/start-checks.ts';
import { startModules } from '../plugins/start-modules.ts';
import type { StartedModules } from '../plugins/start-modules.ts';
import { cloneRootOf, ensureWorkDir, workPaths } from '../work/layout.ts';
import type { LockInfo } from '../work/lock.ts';
import type { CliContext } from './context.ts';
import { withStopSignal } from './stop-signal.ts';

/** A started orchestrator with the parts that the commands also need. */
export interface Runtime {
  config: Config;
  orch: Orchestrator;
  started: StartedModules;
  logger: Logger;
  masker: Masker;
  /** What the probe of the local server found. Set only when the config has `localModel` and the command probed (FR-218). */
  localModel?: LocalModelProbe;
}

/** The exit code of an error: `details.exitCode` of an `OrchError` (usage errors are 2), else 1. */
export function exitCodeOf(error: unknown): number {
  const code = error instanceof OrchError ? error.details?.exitCode : undefined;
  return typeof code === 'number' ? code : 1;
}

/** Prepares the config and the registry. Prints the error lines and returns `undefined` on a problem (exit code 2). */
export async function prepareOrReport(ctx: CliContext): Promise<PreparedStart | undefined> {
  const result = await ctx.prepare();
  if (result.ok) return result.value;
  for (const line of result.error) ctx.io.err(line);
  return undefined;
}

/** The start checks of AC-209.1 and the keychain check. Returns the config for the engine, or the exit code 2 after the messages. */
export function checkStart(ctx: CliContext, prepared: PreparedStart): { config: Config } | { code: number } {
  const { config } = prepared.loaded;
  const errors = startChecks(config, prepared.registry, config.mode);
  for (const error of errors) ctx.io.err(`Start problem: ${error.message}`);
  if (errors.length > 0) return { code: 2 };
  try {
    return { config: prepareEngineConfig(config, ctx.platform) };
  } catch (error) {
    ctx.io.err(errorMessage(error));
    return { code: 2 };
  }
}

/** The name that requests and logs use for the person. */
export function userOf(ctx: CliContext, config: Config): string {
  return config.user.name ?? ctx.env.USER ?? ctx.env.USERNAME ?? 'unknown';
}

/** Makes every `exec` and `http` call of the module stop when `signal` aborts, also together with the signal of the call itself. */
function stoppable(ctx: ModuleContext, signal: AbortSignal): ModuleContext {
  const join = (own?: AbortSignal | null): AbortSignal => (own ? AbortSignal.any([signal, own]) : signal);
  const init = (value?: HttpInit): HttpInit => ({ ...value, signal: join(value?.signal) });
  const { http } = ctx;
  return {
    ...ctx,
    exec: (command, args, options) => ctx.exec(command, args, { ...options, signal: join(options?.signal) }),
    http: { json: <T>(url: string, value?: HttpInit) => http.json<T>(url, init(value)), text: (url, value) => http.text(url, init(value)), request: (url, value) => http.request(url, init(value)) },
  };
}

/**
 * Makes the function that gives each module its `ModuleContext` (AC-812.1). One logger and one masker are shared.
 * Only the module named in `modules.agent` gets `localModel`, when the config has it (AC-608.1).
 * With a `signal`, the `exec` and `http` calls of the modules stop when it aborts (AC-801.2).
 */
export function contextFactory(ctx: Pick<CliContext, 'clock' | 'env' | 'platform'>, config: Config, logger: Logger, masker: Masker, signal?: AbortSignal): (moduleId: string) => Promise<ModuleContext> {
  return async (moduleId) => {
    const model = moduleId === config.modules.agent ? config.localModel : undefined;
    const module = await createModuleContext(moduleId, {
      mode: config.mode,
      workDir: config.workDir,
      clock: ctx.clock,
      logger,
      masker,
      env: ctx.env,
      platform: ctx.platform,
      ...(model === undefined ? {} : { localModel: { provider: model.provider, baseUrl: model.baseUrl, ...(model.roles === undefined ? {} : { roles: model.roles }) } }),
    });
    return signal === undefined ? module : stoppable(module, signal);
  };
}

/** Steps 4 and 5 of AC-218.1. A failed probe or a start error is printed and gives the exit code 2. */
async function probeLocalModelOf(ctx: CliContext, prepared: PreparedStart, config: Config, started: StartedModules, signal: AbortSignal | undefined): Promise<{ probe: LocalModelProbe } | { code: number } | undefined> {
  const seam = ctx.orchestrator ?? {};
  const result = await startLocalModel({
    config,
    registry: prepared.registry,
    adapters: seam.adapters ?? started.live.flatMap((module) => module.instance.adapters),
    env: ctx.env,
    masker: ctx.masker,
    platform: ctx.platform,
    ...(seam.promptStore === undefined ? {} : { promptStore: seam.promptStore }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (result === undefined) return undefined;
  const problems = 'error' in result.outcome ? [result.outcome.error] : result.errors.map((error) => error.message);
  for (const problem of problems) ctx.io.err(`Start problem: ${problem}`);
  return 'error' in result.outcome || problems.length > 0 ? { code: 2 } : { probe: result.outcome.probe };
}

/** The probe of the local server, when the command asks for it. A dry run and the setup mode never probe (AC-218.1). */
function probeStep(ctx: CliContext, prepared: PreparedStart, config: Config, started: StartedModules, options: BootOptions): Promise<{ probe: LocalModelProbe } | { code: number } | undefined> {
  const wanted = options.localModel === true && options.dryRun !== true && options.setup !== true;
  return wanted ? probeLocalModelOf(ctx, prepared, config, started, options.signal) : Promise.resolve(undefined);
}

/** Options of `bootRuntime`. */
export interface BootOptions {
  /** `serve` runs the `check()` of each module, `run-once` does not (AC-209.2). */
  command: 'serve' | 'run-once';
  /** True when the logger also writes to the output. Short commands keep the output clean and use the log file only. */
  logToOutput: boolean;
  dryRun?: boolean;
  /** The command only reads (AC-802.4). */
  readOnly?: boolean;
  /** The folder for what the agent runs of the command write besides their run folders. See `OrchestratorOptions.unitDataDir`. */
  unitDataDir?: string;
  /** Setup mode (AC-815.1): a failed `check()` of a module is printed as `warning: Module <id>: <message>` and the start goes on. */
  setup?: boolean;
  /** The lock of a process that crashed, taken over by this command. The crash is recorded after the start (AC-802.2). */
  staleFrom?: LockInfo;
  /** Probe the local server and check the models of the roles when the config has `localModel` (steps 4 and 5 of AC-218.1). */
  localModel?: boolean;
  /** Aborts at SIGINT or SIGTERM during the start. It stops the programs and calls of the modules and the probe. */
  signal?: AbortSignal;
}

/** Creates the modules of the config and prints their start problems. In setup mode a failed `check()` is a warning. */
async function modulesOf(ctx: CliContext, prepared: PreparedStart, config: Config, logger: Logger, options: BootOptions): Promise<StartedModules | { code: number }> {
  const started = await startModules({
    config,
    registry: prepared.registry,
    command: options.command,
    platform: ctx.platform,
    createContext: contextFactory(ctx, config, logger, ctx.masker, options.signal),
    ...(options.setup === true ? { tolerateCheck: true } : {}),
  });
  // A check that the stop signal ended is not a start problem, so nothing is printed.
  if (options.signal?.aborted === true) return { code: 1 };
  if (options.setup === true) {
    // A module that did not start is already a start problem below. Only a failed check() is a warning.
    const warned = started.checks.filter((entry) => !entry.ok && started.errors.every((error) => error.package !== entry.packageName));
    for (const check of warned) ctx.io.err(`warning: Module ${check.moduleId}: ${check.message}`);
  }
  for (const error of started.errors) ctx.io.err(`Start problem: ${error.message}`);
  return started.errors.length > 0 ? { code: 2 } : started;
}

/**
 * Creates the logger, the modules and the orchestrator from a checked config (FR-811.1). A module that cannot start gives
 * the exit code 2 after its message. `ctx.orchestrator` can replace the adapters and services (tests).
 */
export async function bootRuntime(ctx: CliContext, prepared: PreparedStart, config: Config, options: BootOptions): Promise<Runtime | { code: number }> {
  await ensureWorkDir(config.workDir, cloneRootOf(config.repositories.roots, config.workDir));
  const { masker } = ctx;
  const logger = createLogger({
    clock: ctx.clock,
    masker,
    file: workPaths(config.workDir).logFile,
    stdout: options.logToOutput ? (line) => { ctx.io.out(line.replace(/\n$/, '')); } : false,
  });
  const started = await modulesOf(ctx, prepared, config, logger, options);
  if ('code' in started) return started;
  const seam = ctx.orchestrator ?? {};
  const local = await probeStep(ctx, prepared, config, started, options);
  if (local !== undefined && 'code' in local) return local;
  const orch = await createOrchestrator({
    config,
    registry: prepared.registry,
    clock: ctx.clock,
    mode: config.mode,
    adapters: started.live.flatMap((module) => module.instance.adapters),
    logger,
    masker,
    env: ctx.env,
    platform: ctx.platform,
    ...(ctx.stdout === undefined ? {} : { stdout: ctx.stdout }),
    ...(local === undefined ? {} : { localModel: local.probe }),
    ...(options.dryRun === true ? { dryRun: true, out: (line: string) => { ctx.io.out(line); } } : {}),
    ...(options.readOnly === true ? { readOnly: true } : {}),
    ...(options.unitDataDir === undefined ? {} : { unitDataDir: options.unitDataDir }),
    ...seam,
  });
  return { config, orch, started, logger, masker, ...(local === undefined ? {} : { localModel: local.probe }) };
}

/**
 * Checks the start, boots the orchestrator, runs `work` and stops all units at the end. SIGINT and SIGTERM stop the start and
 * the units (AC-801.2). The handlers are there before the boot, because without them a signal ends Node.js at once and the lock
 * of the command stays. `work` must give its `signal` to an agent run that it starts itself, because the stop of the units does
 * not know such a run.
 */
export async function withRuntime(ctx: CliContext, options: BootOptions, work: (runtime: Runtime, prepared: PreparedStart, signal: AbortSignal) => Promise<number>): Promise<number> {
  const prepared = await prepareOrReport(ctx);
  if (prepared === undefined) return 2;
  const checked = checkStart(ctx, prepared);
  if ('code' in checked) return checked.code;
  return withStopSignal(ctx.proc, async (signal) => {
    const runtime = await bootRuntime(ctx, prepared, checked.config, { ...options, signal });
    if ('code' in runtime) return runtime.code;
    try {
      if (options.staleFrom !== undefined) await runtime.orch.recordStaleLock(options.staleFrom);
      // A signal that came during the start would not fire the listener below, so the work does not begin.
      if (signal.aborted) return 1;
      signal.addEventListener('abort', () => void runtime.orch.stop().catch(() => undefined), { once: true });
      return await work(runtime, prepared, signal);
    } finally {
      await runtime.orch.stop();
    }
  });
}
