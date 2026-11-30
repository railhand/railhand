import { createLogger } from '../log/logger.ts';
import type { Registry } from '../plugins/registry.ts';
import { startModules } from '../plugins/start-modules.ts';
import { pluginId } from '../plugins/types.ts';
import type { ModuleCommandName } from './commands.ts';
import type { CliContext } from './context.ts';
import { checkStart, contextFactory, prepareOrReport } from './runtime.ts';

/** The commands that the installed modules list in `provides.commands`, for `--help` (AC-801.3). */
export function moduleCommandNames(registry: Registry): ModuleCommandName[] {
  return registry.plugins
    .filter((plugin) => plugin.manifest.kind === 'module')
    .flatMap((plugin) => plugin.manifest.provides.commands.map((name) => ({ moduleId: pluginId(plugin), name })));
}

/** True when the words name a command of an installed module. */
export function isModuleCommand(registry: Registry, words: readonly string[]): boolean {
  return moduleCommandNames(registry).some((command) => command.moduleId === words[0] && command.name === words[1]);
}

/**
 * Runs `railhand <module id> <command> [args]` (AC-801.3). The module is created like in `run-once` (no `check()`), then its
 * command runs. It takes no lock. A module that the config does not select gives exit code 2.
 */
export async function runModuleCommand(ctx: CliContext, registry: Registry, words: readonly string[]): Promise<number> {
  const [moduleId = '', name = '', ...args] = words;
  const prepared = await prepareOrReport(ctx);
  if (prepared === undefined) return 2;
  const checked = checkStart(ctx, prepared);
  if ('code' in checked) return checked.code;
  const { config } = checked;
  const { masker } = ctx;
  const logger = createLogger({ clock: ctx.clock, masker, stdout: false });
  const started = await startModules({ config, registry, command: 'run-once', platform: ctx.platform, createContext: contextFactory(ctx, config, logger, masker) });
  for (const error of started.errors) ctx.io.err(`Start problem: ${error.message}`);
  if (started.errors.length > 0) return 2;
  const live = started.live.find((module) => pluginId(module.plugin) === moduleId);
  if (live === undefined) {
    ctx.io.err(`Module ${moduleId} is not selected by the config, so its commands are not available. Add it to the modules block.`);
    return 2;
  }
  const command = live.instance.commands?.find((entry) => entry.name === name);
  if (command === undefined) {
    ctx.io.err(`Module ${moduleId} lists the command ${name}, but its instance has none.`);
    return 2;
  }
  return await command.run(args, ctx.io);
}
