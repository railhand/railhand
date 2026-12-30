import { z } from 'zod';
import { CORE_KEYS, CoreConfigSchema } from './core-schema.ts';
import { applyEnvEntries, mapEnvEntries } from './env-map.ts';
import { checkSecretNames, issuesToErrors } from './issues.ts';
import type { Sources, Tree } from './merge.ts';
import { mergeLayer } from './merge.ts';
import { expandPathValues } from './paths.ts';
import { readPreset } from './presets.ts';
import { checkCoreKeys, loadCoreStage } from './load-core.ts';
import type { CoreStage } from './load-core.ts';
import { describeLines } from './sources.ts';
import type { Config, ConfigError, LoadConfigInput, LoadedConfig, ModuleSchemas, Result } from './types.ts';
import { fail, ok } from './types.ts';

export { loadCoreStage } from './load-core.ts';
export type { CoreStage } from './load-core.ts';

/** The schema of the full config: the core keys and each module block (optional, a missing block is a start check). */
export function buildFullSchema(blocks: Record<string, z.ZodType> = {}): z.ZodObject {
  const shape: Record<string, z.ZodType> = { ...CoreConfigSchema.shape };
  for (const [key, schema] of Object.entries(blocks)) shape[key] = schema.optional();
  // A `web` block without the `web-ui` module is a start check with its own message (AC-209.1).
  if (!('web' in shape)) shape.web = z.looseObject({ auth: z.string().optional() }).optional();
  return z.strictObject(shape);
}

/**
 * Step 6 of AC-202.4: merges the preset that the file names by ID, below the values of the file. Then the core keys are checked
 * again, so `stage.core` has the values of the preset for the registry and for the core rules. It changes `stage`, and a second
 * call does nothing. `presets` is preset ID to file. It returns the errors.
 */
export function mergePreset(stage: CoreStage, input: LoadConfigInput, presets: Record<string, string>): ConfigError[] {
  if (stage.pendingPresetId === undefined) return [];
  const ctx = { files: input.files, platform: input.platform, home: input.home, step: 6, presets };
  const preset = readPreset(stage.pendingPresetId, ctx);
  if (!preset.ok) return [preset.error];
  const merged: Tree = preset.value.merged;
  const sources: Sources = preset.value.sources;
  mergeLayer(merged, stage.merged, '', new Map());
  for (const [key, label] of stage.sources) sources.set(key, label);
  stage.merged = merged;
  stage.sources = sources;
  stage.configFiles.push(...preset.value.files);
  delete stage.pendingPresetId;
  const checked = checkCoreKeys(merged, sources);
  if (!checked.ok) return checked.error;
  stage.core = checked.value;
  return [];
}

function applyDeferredEnv(stage: CoreStage, input: LoadConfigInput, schema: z.ZodType, modules: ModuleSchemas): ConfigError[] {
  const env = stage.deferredEnv;
  const mapping = mapEnvEntries(env, schema, input.platform, { recordKeys: { roles: modules.roleIds ?? [] } });
  if (mapping.errors.length > 0) return mapping.errors.map((error) => ({ ...error, step: 8 }));
  applyEnvEntries(stage.merged, mapping.entries, stage.sources);
  return [];
}

function checkRoles(config: Record<string, unknown>, roleIds: string[] | undefined, sources: Sources): ConfigError[] {
  if (roleIds === undefined) return [];
  const roles = (config.roles ?? {}) as Record<string, unknown>;
  return Object.keys(roles)
    .filter((id) => !roleIds.includes(id))
    .map((id): ConfigError => {
      const source = sources.get(`roles.${id}.model`) ?? sources.get(`roles.${id}.effort`) ?? sources.get(`roles.${id}.skills`);
      const error = { step: 9, path: `roles.${id}`, message: `unknown role ${id}. Known roles: ${roleIds.join(', ')}` };
      return source === undefined ? error : { ...error, source };
    });
}

/** Steps 6 to 9 of AC-202.4, after the plugins are loaded and the registry is built. */
export function finishConfig(stage: CoreStage, input: LoadConfigInput): Result<LoadedConfig, ConfigError[]> {
  const modules = input.modules;
  const presetErrors = mergePreset(stage, input, modules.presets ?? {});
  if (presetErrors.length > 0) return fail(presetErrors);
  const schema = buildFullSchema(modules.blocks);
  const envErrors = applyDeferredEnv(stage, input, schema, modules);
  if (envErrors.length > 0) return fail(envErrors);
  const checked = schema.safeParse(stage.merged);
  if (!checked.success) return fail(issuesToErrors(checked.error.issues, 9, stage.sources));
  const config = checked.data as Config;
  const problems = [...checkSecretNames(config, stage.sources), ...checkRoles(config, modules.roleIds, stage.sources)];
  if (problems.length > 0) return fail(problems);
  expandPathValues(config, CORE_KEYS, input.platform, input.home);
  const lines = describeLines(config, stage.sources);
  return ok({ config, lines, sources: stage.sources, configFiles: stage.configFiles, configPath: stage.configPath, schema });
}

/**
 * Loads the config in one call (section 3.4). `input.modules` has what the loaded modules and packs gave.
 * The real start calls `loadCoreStage` and `finishConfig` with the plugin loading in between.
 */
export function loadConfig(input: LoadConfigInput): Result<LoadedConfig, ConfigError[]> {
  const stage = loadCoreStage(input);
  if (!stage.ok) return stage;
  return finishConfig(stage.value, input);
}
