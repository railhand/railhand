import { errorMessage } from '@railhand/core-api';
import { posix, win32 } from 'node:path';
import { parseArgs } from 'node:util';
import { CORE_KEYS, CoreConfigSchema } from './core-schema.ts';
import type { CoreConfig } from './core-schema.ts';
import { applyEnvEntries, mapEnvEntries } from './env-map.ts';
import { issuesToErrors } from './issues.ts';
import type { Sources, Tree } from './merge.ts';
import { mergeLayer } from './merge.ts';
import { readChain } from './presets.ts';
import type { ConfigError, LoadConfigInput, Result } from './types.ts';
import { fail, ok } from './types.ts';

/** What step 1 to 4 of AC-202.4 produce. Step 5 to 9 go on from here. */
export interface CoreStage {
  /** The checked core keys. Enough to find `plugins.dir` and the prompt pack. */
  core: CoreConfig;
  merged: Tree;
  sources: Sources;
  configFiles: string[];
  /** The path of the main file (AC-201.1), also when the file does not exist. */
  configPath: string;
  pendingPresetId?: string;
  /** Environment variables that wait for step 8. */
  deferredEnv: Record<string, string>;
}

/** Reads the global options that the config needs: `--config` and `--mode`. Other options are left to the CLI. */
function configArgs(args: string[]): { config?: string; mode?: string } {
  const { values } = parseArgs({ args, strict: false, allowPositionals: true, options: { config: { type: 'string' }, mode: { type: 'string' } } });
  return {
    ...(typeof values.config === 'string' ? { config: values.config } : {}),
    ...(typeof values.mode === 'string' ? { mode: values.mode } : {}),
  };
}

function envValue(env: Record<string, string | undefined>, name: string, platform: NodeJS.Platform): string | undefined {
  const key = Object.keys(env).find((candidate) => (platform === 'win32' ? candidate.toUpperCase() === name : candidate === name));
  const value = key === undefined ? undefined : env[key];
  return value === undefined || value.trim() === '' ? undefined : value;
}

function coreOnly(merged: Tree): Tree {
  const core = new Set(CORE_KEYS);
  return Object.fromEntries(Object.entries(merged).filter(([key]) => core.has(key)));
}

/** Steps 1 to 4 of AC-202.4: arguments, file with path presets, environment of core keys, check of core keys. */
export function loadCoreStage(input: LoadConfigInput): Result<CoreStage, ConfigError[]> {
  const args = configArgs(input.args);
  const named = args.config ?? envValue(input.env, 'RAILHAND_CONFIG', input.platform);
  const api = input.platform === 'win32' ? win32 : posix;
  const path = named ?? api.join(input.home, '.railhand', 'config.yaml');
  const ctx = { files: input.files, platform: input.platform, home: input.home, step: 2 };
  const stage: Omit<CoreStage, 'core'> = { merged: {}, sources: new Map(), configFiles: [], configPath: path, deferredEnv: {} };
  let chain;
  try {
    if (named !== undefined || input.files.read(path) !== undefined) chain = readChain(path, ctx);
  } catch (error) {
    return fail([{ step: 2, path, message: `Cannot read the config file: ${errorMessage(error)}` }]);
  }
  if (chain !== undefined) {
    if (!chain.ok) return fail([chain.error]);
    stage.merged = chain.value.merged;
    stage.sources = chain.value.sources;
    stage.configFiles = chain.value.files;
    if (chain.value.pendingId !== undefined) stage.pendingPresetId = chain.value.pendingId;
  }
  const mapping = mapEnvEntries(input.env, CoreConfigSchema, input.platform, { lenient: true });
  if (mapping.errors.length > 0) return fail(mapping.errors);
  applyEnvEntries(stage.merged, mapping.entries, stage.sources);
  stage.deferredEnv = mapping.deferred;
  if (args.mode !== undefined) {
    mergeLayer(stage.merged, { mode: args.mode }, 'argument', stage.sources);
  }
  const checked = CoreConfigSchema.safeParse(coreOnly(stage.merged));
  if (!checked.success) return fail(issuesToErrors(checked.error.issues, 4, stage.sources));
  return ok({ ...stage, core: checked.data });
}
