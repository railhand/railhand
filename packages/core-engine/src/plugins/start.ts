import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { SHARED_CORE_KEYS } from '../config/core-schema.ts';
import { finishConfig, loadConfig, loadCoreStage, mergePreset } from '../config/load.ts';
import { nodeFileReader } from '../config/node-files.ts';
import { expandConfigPath } from '../config/paths.ts';
import { shapeOf } from '../config/schema-walk.ts';
import type { ConfigError, FileReader, LoadConfigInput, LoadedConfig, ModuleSchemas, Result } from '../config/types.ts';
import { fail, formatConfigErrors, ok } from '../config/types.ts';
import { loadPlugins } from './load.ts';
import { overrideDirErrors } from './override-dirs.ts';
import { buildRegistry, sortPlugins } from './registry.ts';
import type { Registry } from './registry.ts';
import type { LoadedPlugin, StartError } from './types.ts';

/** Options of `prepareStart`. */
export interface PrepareStartOptions {
  args: string[];
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  home: string;
  /** The folder of the distribution package (AC-1001.1). */
  distributionDir?: string;
  files?: FileReader;
  coreZodVersion?: string;
}

/** A text that is read in place of a file (the new text of a config file that is not written yet). */
export interface ConfigOverlay {
  path: string;
  text: string;
}

/** The config, the plugins and the registry of one process. */
export interface PreparedStart {
  loaded: LoadedConfig;
  registry: Registry;
  plugins: readonly LoadedPlugin[];
  /**
   * Loads the config again with the same arguments, environment, presets and module schemas as the start, and with `overlay.text`
   * in place of the file `overlay.path` (D-78). It writes nothing and does not change the running process.
   */
  recheck: (overlay: ConfigOverlay) => Result<LoadedConfig, ConfigError[]>;
}

/** The function of `PreparedStart.recheck` for a load input and the module schemas of the start. */
export function recheckOf(base: LoadConfigInput, modules: ModuleSchemas): PreparedStart['recheck'] {
  return (overlay) => {
    const files: FileReader = { read: (path) => (path === overlay.path ? overlay.text : base.files.read(path)) };
    return loadConfig({ ...base, files, modules });
  };
}

function formatErrors(errors: StartError[]): string[] {
  return errors.map((error) => `[start] ${error.message}`);
}

/** The config blocks of the loaded modules, taken from the shape of each `configSchema`. */
export function moduleBlocks(plugins: readonly LoadedPlugin[]): { blocks: Record<string, z.ZodType>; errors: StartError[] } {
  const blocks: Record<string, z.ZodType> = {};
  const errors: StartError[] = [];
  for (const plugin of plugins) {
    if (plugin.provider === undefined || plugin.manifest.configKeys.length === 0) continue;
    const shape = shapeOf(plugin.provider.configSchema);
    for (const key of plugin.manifest.configKeys) {
      const block = shape?.[key];
      if (block === undefined) {
        errors.push({ code: 'config-schema', package: plugin.packageName, message: `${plugin.packageName}: configSchema must be an object schema with the key "${key}" (its configKeys)` });
      } else if (!SHARED_CORE_KEYS.includes(key)) {
        blocks[key] = block;
      }
    }
  }
  return { blocks, errors };
}

/** The preset IDs of the content packs: `presets/<id>.yaml` (AC-205.3). */
export function presetFiles(plugins: readonly LoadedPlugin[]): Record<string, string> {
  const presets: Record<string, string> = {};
  for (const plugin of plugins) {
    const dir = join(plugin.dir, 'presets');
    if (plugin.manifest.kind !== 'content-pack' || !existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      if (name.endsWith('.yaml')) presets[name.slice(0, -5)] ??= join(dir, name);
    }
  }
  return presets;
}

/**
 * The start in the order of AC-202.4: arguments, file, environment, check of core keys, load of the
 * plugins, presets by ID (with a second check of the core keys), registry, environment of module blocks and roles, check of the
 * full config.
 * The error value is a list of lines for the user. The exit code is 2.
 */
export async function prepareStart(options: PrepareStartOptions): Promise<Result<PreparedStart, string[]>> {
  const base: LoadConfigInput = { args: options.args, env: options.env, platform: options.platform, home: options.home, files: options.files ?? nodeFileReader, modules: {} };
  const stage = loadCoreStage(base);
  if (!stage.ok) return fail(formatConfigErrors(stage.error).split('\n'));
  const expand = (path: string): string => expandConfigPath(path, options.platform, options.home);
  const pluginsDir = expand(stage.value.core.plugins.dir);
  const loadOptions = { pluginsDir, ...(options.distributionDir === undefined ? {} : { distributionDir: options.distributionDir }), ...(options.coreZodVersion === undefined ? {} : { coreZodVersion: options.coreZodVersion }) };
  const found = await loadPlugins(loadOptions);
  if (found.errors.length > 0) return fail(formatErrors(found.errors));
  const presets = presetFiles(sortPlugins(found.plugins));
  // The preset comes before the registry, because it can set `prompts` and `skills`.
  const presetErrors = mergePreset(stage.value, base, presets);
  if (presetErrors.length > 0) return fail(formatConfigErrors(presetErrors).split('\n'));
  const { core } = stage.value;
  // Before the registry, which reads these two folders.
  const noFolder = overrideDirErrors({ prompts: core.prompts, skills: core.skills }, { step: 7, sources: stage.value.sources, expand });
  if (noFolder.length > 0) return fail(formatConfigErrors(noFolder).split('\n'));
  const overrideDir = core.prompts.overrideDir === undefined ? undefined : expand(core.prompts.overrideDir);
  const skillsDir = core.skills.overrideDir === undefined ? undefined : expand(core.skills.overrideDir);
  const built = buildRegistry(found.plugins, { prompts: { pack: core.prompts.pack, overrideDir }, skills: { overrideDir: skillsDir } });
  if (!built.ok) return fail(formatErrors(built.error));
  const { blocks, errors } = moduleBlocks(built.value.plugins);
  if (errors.length > 0) return fail(formatErrors(errors));
  const modules: ModuleSchemas = { blocks, presets, roleIds: built.value.ids('role') };
  const config = finishConfig(stage.value, { ...base, modules });
  if (!config.ok) return fail(formatConfigErrors(config.error).split('\n'));
  // The same check for the folders of the module blocks, which are known only now.
  const noModuleFolder = overrideDirErrors(config.value.config, { step: 9, sources: config.value.sources, expand });
  if (noModuleFolder.length > 0) return fail(formatConfigErrors(noModuleFolder).split('\n'));
  return ok({ loaded: config.value, registry: built.value, plugins: built.value.plugins, recheck: recheckOf(base, modules) });
}
