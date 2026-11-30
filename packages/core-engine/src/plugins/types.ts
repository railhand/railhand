import type { Manifest, ModuleProvider } from '@railhand/core-api';

/** The major version of `core-api` that this engine supports. A manifest `coreApi` must be equal (FR-209). */
export const CORE_API_MAJOR = 1;

/** A problem that stops the start. The CLI exits with code 2 (AC-209.1). */
export interface StartError {
  /** A short stable code, for example `plugin-manifest` or `unknown-module`. */
  code: string;
  message: string;
  /** The package name, when the problem belongs to one package. */
  package?: string;
}

/** Where a plugin was found. */
export type PluginOrigin = 'distribution' | 'plugins-dir';

/** A plugin that was found, checked and (for a module) imported. */
export interface LoadedPlugin {
  packageName: string;
  version: string;
  /** The package folder (real path). */
  dir: string;
  origin: PluginOrigin;
  manifest: Manifest;
  /** The default export. Only for `kind: module`. */
  provider?: ModuleProvider<unknown>;
  /** The version of the `zod` that the plugin resolves, when it has one. */
  zodVersion?: string;
}

/** The result of loading plugins. A bad plugin gives errors, the good ones are still returned. */
export interface PluginLoad {
  plugins: LoadedPlugin[];
  errors: StartError[];
}

/** The ID that a user writes for a plugin: the module ID, or the package name for a pack. */
export function pluginId(plugin: LoadedPlugin): string {
  return plugin.manifest.id ?? plugin.packageName;
}

/** A plugin that was built for another `core-api` major version is a start error (FR-209). */
export function checkCoreApi(plugin: LoadedPlugin): StartError | undefined {
  if (plugin.manifest.coreApi === CORE_API_MAJOR) return undefined;
  return {
    code: 'core-api',
    package: plugin.packageName,
    message: `${plugin.packageName} needs core-api major ${String(plugin.manifest.coreApi)}, but this engine has major ${String(CORE_API_MAJOR)}`,
  };
}
