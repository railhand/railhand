import type { CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { expandPathValues } from '../config/paths.ts';
import type { Config } from '../config/types.ts';
import type { Registry } from './registry.ts';
import { selectModules } from './selection.ts';
import { moduleConfigOf } from './start-checks.ts';
import type { LoadedPlugin, StartError } from './types.ts';
import { pluginId } from './types.ts';

/** A module that was created from the config. */
export interface LiveModule {
  plugin: LoadedPlugin;
  instance: ModuleInstance;
}

/** The result of `check()` of one module. */
export interface ModuleCheck {
  moduleId: string;
  packageName: string;
  ok: boolean;
  message: string;
  warnings: string[];
}

/** What `startModules` gives back. */
export interface StartedModules {
  live: LiveModule[];
  checks: ModuleCheck[];
  errors: StartError[];
}

/** Options of `startModules`. */
export interface StartModulesOptions {
  config: Config;
  registry: Registry;
  /** `serve` and `doctor` run `check()`. `run-once` does not (AC-209.2). */
  command: 'serve' | 'run-once' | 'doctor';
  /** For the `~` of the module defaults. */
  platform: NodeJS.Platform;
  createContext(moduleId: string): ModuleContext | Promise<ModuleContext>;
  /** A failed `check()` is no start error. The command prints it as a warning (setup mode, AC-815.1). */
  tolerateCheck?: boolean;
}

/**
 * `ctx.bestPracticesPackDir` of every module (AC-1401.8). A module cannot look at the plugins itself. The loader refuses a
 * package name that is installed twice (AC-207.4), so one name has one folder.
 */
function packDirLookup(registry: Registry): (packageName: string) => string | undefined {
  const packs = registry.plugins.filter((plugin) => plugin.manifest.kind === 'best-practices-pack');
  const folders = new Map(packs.map((plugin) => [plugin.packageName, plugin.dir]));
  return (packageName) => folders.get(packageName);
}

function failure(plugin: LoadedPlugin, message: string): { check: ModuleCheck; error: StartError } {
  const id = pluginId(plugin);
  return {
    check: { moduleId: id, packageName: plugin.packageName, ok: false, message, warnings: [] },
    error: { code: 'module-check', package: plugin.packageName, message: `Module ${id}: ${message}` },
  };
}

function describe(plugin: LoadedPlugin, result: CheckResult): ModuleCheck {
  return { moduleId: pluginId(plugin), packageName: plugin.packageName, ok: result.ok, message: result.message, warnings: result.warnings ?? [] };
}

/**
 * Creates the selected modules and, for `serve` and `doctor`, runs `check()` of each one (AC-209.2).
 * A module that fails to start or whose check fails gives a start error. All modules are tried.
 * With `tolerateCheck` a failed `check()` (it returns `ok: false` or throws) is only listed in `checks`, and the module stays live (setup mode, AC-815.1).
 */
export async function startModules(options: StartModulesOptions): Promise<StartedModules> {
  const result: StartedModules = { live: [], checks: [], errors: [] };
  const bestPracticesPackDir = packDirLookup(options.registry);
  for (const plugin of selectModules(options.config, options.registry).modules) {
    const provider = plugin.provider;
    if (provider === undefined) continue;
    const parsed = provider.configSchema.safeParse(moduleConfigOf(options.config, plugin));
    if (!parsed.success) {
      const problem = failure(plugin, `its config is not valid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(', ')}`);
      result.checks.push(problem.check);
      result.errors.push(problem.error);
      continue;
    }
    let instance: ModuleInstance;
    try {
      const ctx: ModuleContext = { ...(await options.createContext(pluginId(plugin))), bestPracticesPackDir };
      // Defaults of the module schema can hold `~`, so the paths are expanded again (AC-201.3).
      expandPathValues(parsed.data as Record<string, unknown>, [], options.platform, ctx.paths.home);
      instance = await provider.create(parsed.data, ctx);
    } catch (error) {
      const problem = failure(plugin, errorMessage(error));
      result.checks.push(problem.check);
      result.errors.push(problem.error);
      continue;
    }
    result.live.push({ plugin, instance });
    if (options.command === 'run-once') continue;
    const check = await checkOf(plugin, provider, instance);
    result.checks.push(check);
    if (!check.ok && options.tolerateCheck !== true) result.errors.push({ code: 'module-check', package: plugin.packageName, message: `Module ${check.moduleId}: ${check.message}` });
  }
  return result;
}

async function checkOf(plugin: LoadedPlugin, provider: ModuleProvider<unknown>, instance: ModuleInstance): Promise<ModuleCheck> {
  try {
    return describe(plugin, await provider.check(instance));
  } catch (error) {
    return failure(plugin, errorMessage(error)).check;
  }
}
