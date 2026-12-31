import { bestPracticesCommand } from '../commands/best-practices.ts';
import { configCommand } from '../commands/config.ts';
import { doctorCommand } from '../commands/doctor.ts';
import { knowledgeCommand } from '../commands/knowledge.ts';
import { leadStatusCommand } from '../commands/lead-status.ts';
import { mergeLiveStatus } from '../engine/status-snapshot.ts';
import { pluginListCommand } from '../commands/plugin-list.ts';
import { expandConfigPath } from '../config/paths.ts';
import { loadCoreStage } from '../config/load.ts';
import { nodeFileReader } from '../config/node-files.ts';
import { formatConfigErrors } from '../config/types.ts';
import { createLogger } from '../log/logger.ts';
import { addPlugin } from '../plugins/add.ts';
import { startChecks } from '../plugins/start-checks.ts';
import { startLocalModel } from '../local-model/start.ts';
import { expandHome } from '../platform/paths.ts';
import { startModules } from '../plugins/start-modules.ts';
import { healthCommand, pollSecondsOf } from '../serve/health.ts';
import { bestPracticesDeps, withTempBase } from './best-practices-deps.ts';
import type { Handler } from './context.ts';
import { contextFactory, prepareOrReport, withRuntime } from './runtime.ts';
import { withStopSignal } from './stop-signal.ts';

/** `config show` and `config schema` (FR-206). Read only. */
export function configHandler(sub: 'show' | 'schema'): Handler {
  return async (ctx) => {
    const start = await prepareOrReport(ctx);
    return start === undefined ? 2 : configCommand([sub], start, ctx.io, ctx.platform, ctx.home);
  };
}

/** `plugin list` (read only) and `plugin add` (FR-211, FR-212). `plugin add` needs only `plugins.dir`, so it works with a broken plugin. */
export function pluginHandler(sub: 'list' | 'add'): Handler {
  return async (ctx, args) => {
    if (sub === 'list') {
      const start = await prepareOrReport(ctx);
      return start === undefined ? 2 : pluginListCommand(start.registry, ctx.io);
    }
    const [given = ''] = args;
    const source = expandHome(given, { platform: ctx.platform, home: ctx.home });
    const stage = loadCoreStage({ args: ctx.argv, env: ctx.env, platform: ctx.platform, home: ctx.home, files: ctx.files ?? nodeFileReader, modules: {} });
    if (!stage.ok) {
      ctx.io.err(formatConfigErrors(stage.error));
      return 2;
    }
    const pluginsDir = expandConfigPath(stage.value.core.plugins.dir, ctx.platform, ctx.home);
    return withStopSignal(ctx.proc, (signal) => addPlugin({ source, pluginsDir, exec: ctx.exec, tmpDir: ctx.tmpDir, io: ctx.io, env: ctx.env, signal }));
  };
}

/**
 * `doctor` (AC-212.2). It runs the `check()` of each module and exits 1 for a failure, a missing tool or an old `gitleaks`.
 * SIGINT and SIGTERM stop the tools and the calls of the checks (AC-801.2).
 */
export const doctorHandler: Handler = async (ctx) => {
  const start = await prepareOrReport(ctx);
  if (start === undefined) return 2;
  const { config } = start.loaded;
  const { masker } = ctx;
  const logger = createLogger({ clock: ctx.clock, masker, stdout: false });
  return withStopSignal(ctx.proc, async (signal) => {
    const modules = await startModules({
      config,
      registry: start.registry,
      command: 'doctor',
      platform: ctx.platform,
      createContext: contextFactory(ctx, config, logger, masker, signal),
    });
    if (signal.aborted) return 1;
    const localModel = await startLocalModel({ config, registry: start.registry, adapters: modules.live.flatMap((module) => module.instance.adapters), env: ctx.env, masker, platform: ctx.platform, signal });
    return doctorCommand({ prepared: start, exec: ctx.exec, startErrors: startChecks(config, start.registry, config.mode), modules, env: ctx.env, signal, ...(localModel === undefined ? {} : { localModel }) }, ctx.io);
  });
};

/** `health` (AC-807.2). It reads `<workDir>/heartbeat` only. */
export const healthHandler: Handler = async (ctx) => {
  const start = await prepareOrReport(ctx);
  if (start === undefined) return 2;
  const { config } = start.loaded;
  return healthCommand({ workDir: config.workDir, pollSeconds: pollSecondsOf(config), clock: ctx.clock }, ctx.io);
};

/** `knowledge show [<repo>]`. It reads files and needs no module. */
export const knowledgeHandler: Handler = async (ctx, args) => {
  const start = await prepareOrReport(ctx);
  if (start === undefined) return 2;
  const { config } = start.loaded;
  const name = config.user.name ?? 'owner';
  return knowledgeCommand(['show', ...args], { workDir: config.workDir, config, clock: ctx.clock, owner: { id: name, name } }, ctx.io);
};

/**
 * `lead status` (AC-707.3). It reads and decides like a tick and changes nothing. A new process has no running units and no breaker
 * states, so it shows the saved state (blocked reasons, waits, failures) and reads the snapshot that a running `serve` writes after
 * each tick, when the lock of the work folder is held. Without it the output says what is missing.
 */
export const leadHandler: Handler = (ctx) =>
  withRuntime(ctx, { command: 'run-once', logToOutput: false, readOnly: true }, (runtime) => {
    const { engine } = runtime.orch;
    const live = { workDir: engine.core.workDir, clock: ctx.clock, pollSeconds: pollSecondsOf(engine.core) };
    return leadStatusCommand(['status'], { clock: ctx.clock, cfg: engine.leadCfg, load: async () => mergeLiveStatus(await runtime.orch.leadStatus(), live) }, ctx.io);
  });

/** `best-practices status` and `best-practices update` (FR-510). Neither takes the lock (AC-510.4) or runs a local model agent (AC-608.5, AC-608.11). */
export function bestPracticesHandler(sub: 'status' | 'update'): Handler {
  return (ctx, args) => {
    const flags = [...(ctx.flags.version === undefined ? [] : ['--version', ctx.flags.version]), ...(ctx.flags.all ? ['--all'] : [])];
    // The temporary folder takes all that the agent runs write, so an update changes nothing that a running `serve` uses (AC-510.4).
    return withTempBase(ctx.tmpDir, (baseDir) =>
      withRuntime(ctx, { command: 'run-once', logToOutput: false, readOnly: sub === 'status', unitDataDir: baseDir }, (runtime, _prepared, signal) =>
        bestPracticesCommand([sub, ...args, ...flags], bestPracticesDeps(ctx, runtime, baseDir, signal), ctx.io),
      ),
    );
  };
}

