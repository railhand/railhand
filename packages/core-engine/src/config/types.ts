import type { z } from 'zod';
import type { CoreConfig } from './core-schema.ts';
import type { Sources } from './merge.ts';

/** A result without exceptions. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

/** One problem of the config. `step` is the number of AC-202.4. */
export interface ConfigError {
  step: number;
  /** The key path, for example `limits.maxFixRound` or the name of an environment variable. */
  path: string;
  message: string;
  /** Where the wrong value came from: `file:<path>`, `env:<NAME>` or `argument`. */
  source?: string;
}

/** Reads a text file. Returns `undefined` when the file does not exist. */
export interface FileReader {
  read(path: string): string | undefined;
}

/** What the loaded modules and packs give to the config loader (step 2 of AC-202.2). */
export interface ModuleSchemas {
  /** Config key to the schema of its block. */
  blocks?: Record<string, z.ZodType>;
  /** Preset ID to the file `presets/<id>.yaml` of a content pack. */
  presets?: Record<string, string>;
  /** Role IDs of the registry. */
  roleIds?: string[];
}

/** The input of `loadConfig` (section 3.4). */
export interface LoadConfigInput {
  args: string[];
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  home: string;
  files: FileReader;
  modules: ModuleSchemas;
}

/** The full config: core keys and the blocks of the loaded modules. */
export type Config = CoreConfig & Record<string, unknown>;

/** The value of a key and where it came from, for `config show`. */
export interface ValueLine {
  path: string;
  value: unknown;
  source: string;
}

/** The result of a load. */
export interface LoadedConfig {
  config: Config;
  /** One line per leaf value with its source (FR-206). */
  lines: ValueLine[];
  /** The source of each key path, with the key parts joined by `.` (a list is one leaf). */
  sources: Sources;
  /** The config files that were read, first the main file. */
  configFiles: string[];
  /** The path of the main file (AC-201.1), also when the file does not exist. */
  configPath: string;
  /** The schema that checked the config (core keys and module blocks). */
  schema: z.ZodType;
}

export function ok<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

export function fail<E>(error: E): { ok: false; error: E } {
  return { ok: false, error };
}

/** One line of text for an error, for example `[step 4] limits.maxFixRound: Unknown key (file:/x/config.yaml)`. */
export function formatConfigError(error: ConfigError): string {
  const source = error.source === undefined ? '' : ` (${error.source})`;
  return `[step ${String(error.step)}] ${error.path}: ${error.message}${source}`;
}

/** All errors, one per line. */
export function formatConfigErrors(errors: ConfigError[]): string {
  return errors.map(formatConfigError).join('\n');
}
