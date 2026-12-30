import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ManifestSchema, ModuleProviderSchema, errorMessage } from '@railhand/core-api';
import type { ModuleProvider } from '@railhand/core-api';
import type { Candidate, DiscoverOptions } from './discover.ts';
import { discoverPlugins } from './discover.ts';
import { formatManifestIssues, installedVersion, majorOf, resolveEntry } from './package-info.ts';
import { linkPeers } from './peers.ts';
import type { LoadedPlugin, PluginLoad, StartError } from './types.ts';
import { checkCoreApi } from './types.ts';

/** Options of `loadPlugins`. */
export interface LoadPluginsOptions extends DiscoverOptions {
  /** The version of the `zod` of `core-api`. The default is the version that `core-api` resolves. */
  coreZodVersion?: string;
}

/** The version of the `zod` that `core-api` resolves (FR-208). */
export function coreZodVersion(): string {
  const entry = fileURLToPath(import.meta.resolve('@railhand/core-api'));
  return installedVersion('zod', dirname(entry)) ?? '0.0.0';
}

function entryOf(candidate: Candidate): string {
  if (candidate.origin === 'distribution') {
    try {
      return createRequire(join(candidate.dir, 'package.json')).resolve(candidate.packageName);
    } catch {
      return resolveEntry(candidate.pkg, candidate.dir);
    }
  }
  return resolveEntry(candidate.pkg, candidate.dir);
}

function checkManifest(candidate: Candidate): { plugin: LoadedPlugin } | { error: StartError } {
  const checked = ManifestSchema.safeParse(candidate.pkg.railhand);
  if (!checked.success) {
    return { error: { code: 'plugin-manifest', package: candidate.packageName, message: `${join(candidate.dir, 'package.json')}: ${formatManifestIssues(checked.error)}` } };
  }
  const zodVersion = installedVersion('zod', candidate.dir);
  const plugin: LoadedPlugin = {
    packageName: candidate.packageName,
    version: candidate.pkg.version ?? '0.0.0',
    dir: candidate.dir,
    origin: candidate.origin,
    manifest: checked.data,
  };
  if (zodVersion !== undefined) plugin.zodVersion = zodVersion;
  return { plugin };
}

function checkZod(plugin: LoadedPlugin, coreVersion: string): StartError | undefined {
  if (plugin.zodVersion === undefined || majorOf(plugin.zodVersion) === majorOf(coreVersion)) return undefined;
  return {
    code: 'zod-version',
    package: plugin.packageName,
    message: `${plugin.packageName} uses zod ${plugin.zodVersion}, but core-api uses zod ${coreVersion}. The major versions must be equal`,
  };
}

async function importProvider(plugin: LoadedPlugin, candidate: Candidate, peerProblem?: string): Promise<StartError | undefined> {
  const entry = entryOf(candidate);
  let exported: unknown;
  try {
    exported = ((await import(pathToFileURL(entry).href)) as { default?: unknown }).default;
  } catch (error) {
    const peers = peerProblem === undefined ? '' : `. The links to zod and core-api failed: ${peerProblem}`;
    return { code: 'plugin-import', package: plugin.packageName, message: `Cannot import ${entry}: ${errorMessage(error)}${peers}` };
  }
  const checked = ModuleProviderSchema.safeParse(exported);
  if (!checked.success) {
    const details = checked.error.issues.map((issue) => `${issue.path.join('.') || 'default export'}: ${issue.message}`).join(', ');
    return { code: 'plugin-provider', package: plugin.packageName, message: `The default export of ${entry} is not a module provider: ${details}` };
  }
  if (checked.data.id !== plugin.manifest.id) {
    return { code: 'plugin-provider', package: plugin.packageName, message: `The provider ID "${checked.data.id}" differs from the manifest ID "${plugin.manifest.id ?? ''}"` };
  }
  // The schema is only a check. Its result is a copy that loses the methods and private fields of a class instance.
  plugin.provider = exported as ModuleProvider<unknown>;
  return undefined;
}

/** A module in `plugins.dir` gets links to the `zod` and `core-api` of the host when it has none. Returns the reason when linking failed. */
async function provideHostPeers(candidate: Candidate): Promise<string | undefined> {
  const manifest = candidate.pkg.railhand as { kind?: unknown } | undefined;
  if (candidate.origin !== 'plugins-dir' || manifest?.kind !== 'module') return undefined;
  return await linkPeers(candidate.dir).then(() => undefined, (error: unknown) => errorMessage(error));
}

/** Checks and imports one candidate. Returns the plugin, or the problem. */
async function loadOne(candidate: Candidate, names: Set<string>, coreVersion: string): Promise<LoadedPlugin | StartError> {
  const peerProblem = await provideHostPeers(candidate);
  const checked = checkManifest(candidate);
  if ('error' in checked) return checked.error;
  const { plugin } = checked;
  const isModule = plugin.manifest.kind === 'module';
  const problem = names.has(candidate.packageName)
    ? { code: 'plugin-duplicate', package: candidate.packageName, message: `${candidate.packageName} is installed twice (${candidate.dir})` }
    : (checkZod(plugin, coreVersion) ?? (isModule ? (checkCoreApi(plugin) ?? (await importProvider(plugin, candidate, peerProblem))) : undefined));
  return problem ?? plugin;
}

/**
 * Finds, checks and imports the plugins (FR-207, FR-208). The manifest, the `zod` version, the `core-api` major version and the
 * default export are checked in this order, before the module is used. Packs have no code to import. A plugin that throws
 * while it is checked is an error with its package name, and the others still load.
 */
export async function loadPlugins(options: LoadPluginsOptions): Promise<PluginLoad> {
  const found = discoverPlugins(options);
  const result: PluginLoad = { plugins: [], errors: [...found.errors] };
  const coreVersion = options.coreZodVersion ?? coreZodVersion();
  const names = new Set<string>();
  for (const candidate of found.candidates) {
    try {
      const loaded = await loadOne(candidate, names, coreVersion);
      if ('code' in loaded) result.errors.push(loaded);
      else result.plugins.push(loaded);
    } catch (error) {
      result.errors.push({ code: 'plugin-load', package: candidate.packageName, message: `Cannot load ${candidate.dir}: ${errorMessage(error)}` });
    }
    names.add(candidate.packageName);
  }
  return result;
}
