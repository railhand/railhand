import type { PortName, ReviewCheck } from '@railhand/core-api';
import { CORE_KEYS, SHARED_CORE_KEYS } from '../config/core-schema.ts';
import type { Result } from '../config/types.ts';
import { fail, ok } from '../config/types.ts';
import type { ItemKind, ItemSource } from './items.ts';
import { itemKey, listItems } from './items.ts';
import { collectItems, overrideSchemaErrors } from './registry-items.ts';
import type { LoadedPlugin, StartError } from './types.ts';

/** The part of the config that the registry needs (core keys only, step 7 of AC-202.4). */
export interface RegistryConfig {
  prompts: { pack: string; overrideDir?: string | undefined };
  skills: { overrideDir?: string | undefined };
}

/** An adapter that a module declares in its manifest, or a built-in adapter of the core. */
export interface RegisteredAdapter {
  port: PortName;
  id: string;
  /** The module that makes it. `undefined` for a built-in adapter. */
  plugin?: LoadedPlugin;
}

/** Adapters that the core makes itself (architecture section 5). */
export const BUILTIN_ADAPTERS: readonly RegisteredAdapter[] = [
  { port: 'Notifier', id: 'console' },
  { port: 'BestPracticesProvider', id: 'none' },
  { port: 'LeadAdvisor', id: 'agent' },
  { port: 'LeadAdvisor', id: 'none' },
];

/** A review check with the package that gives it. */
export interface RegisteredReviewCheck extends ReviewCheck {
  packageName: string;
}

/** The one registry of a process. It does not change after the build (AC-210.1). */
export interface Registry {
  readonly plugins: readonly LoadedPlugin[];
  readonly adapters: readonly RegisteredAdapter[];
  readonly reviewChecks: readonly RegisteredReviewCheck[];
  /** The files of the override folders, sorted (AC-212.1). */
  readonly overrideFiles: readonly string[];
  /** Override folder first, then a replacing plugin, then the pack (AC-210.2). */
  lookup(kind: ItemKind, id: string): ItemSource | undefined;
  ids(kind: ItemKind): string[];
  /** A loaded plugin by its module ID, or by its package name. */
  find(id: string): LoadedPlugin | undefined;
  adaptersOf(port: PortName): RegisteredAdapter[];
}

function rank(plugin: LoadedPlugin): number {
  return plugin.origin === 'distribution' ? 0 : 1;
}

/** The fixed order of AC-210.1: distribution packages by name, then plugin folders by name. */
export function sortPlugins(plugins: readonly LoadedPlugin[]): LoadedPlugin[] {
  return [...plugins].sort((a, b) => rank(a) - rank(b) || a.packageName.localeCompare(b.packageName));
}

function ownerErrors(plugins: LoadedPlugin[]): StartError[] {
  const errors: StartError[] = [];
  const ids = new Map<string, string>();
  const keys = new Map<string, string>(CORE_KEYS.map((key) => [key, 'the core']));
  const adapters = new Map<string, string>();
  const clash = (what: string, other: string, name: string): void => {
    errors.push({ code: 'plugin-clash', package: name, message: `${other} and ${name} have the same ${what}` });
  };
  for (const plugin of plugins) {
    const name = plugin.packageName;
    const id = plugin.manifest.kind === 'module' ? plugin.manifest.id : undefined;
    if (id !== undefined) {
      const other = ids.get(id);
      if (other === undefined) ids.set(id, name);
      else clash(`module ID "${id}"`, other, name);
    }
    for (const key of plugin.manifest.configKeys.filter((candidate) => !SHARED_CORE_KEYS.includes(candidate))) {
      const other = keys.get(key);
      if (other === undefined) keys.set(key, name);
      else clash(`config key "${key}"`, other, name);
    }
    for (const adapter of plugin.manifest.provides.adapters) {
      const key = `${adapter.port}:${adapter.id}`;
      const other = adapters.get(key);
      if (other === undefined) adapters.set(key, name);
      else clash(`adapter ${key}`, other, name);
    }
  }
  return errors;
}

function overrides(config: RegistryConfig): { map: Map<string, ItemSource>; files: string[] } {
  const map = new Map<string, ItemSource>();
  const files: string[] = [];
  const dirs: [ItemKind, string | undefined][] = [
    ['prompt', config.prompts.overrideDir],
    ['skill', config.skills.overrideDir],
  ];
  for (const [kind, dir] of dirs) {
    if (dir === undefined) continue;
    for (const item of listItems(dir, kind, true)) {
      map.set(itemKey(kind, item.id), { kind, id: item.id, file: item.file, origin: 'override' });
      files.push(item.file);
    }
  }
  return { map, files: files.sort() };
}

/**
 * Builds the registry once at start (FR-210). A problem of AC-207.3 or AC-210.3 gives an error,
 * and all errors are returned together.
 */
export function buildRegistry(loaded: readonly LoadedPlugin[], config: RegistryConfig): Result<Registry, StartError[]> {
  const plugins = sortPlugins(loaded);
  const { items, errors } = collectItems(plugins, config.prompts.pack);
  errors.push(...ownerErrors(plugins));
  const override = overrides(config);
  errors.push(...overrideSchemaErrors(items, override.map));
  if (errors.length > 0) return fail(errors);
  const adapters: RegisteredAdapter[] = [
    ...BUILTIN_ADAPTERS,
    ...plugins.flatMap((plugin) => plugin.manifest.provides.adapters.map((adapter) => ({ port: adapter.port, id: adapter.id, plugin }))),
  ];
  const lookup = (kind: ItemKind, id: string): ItemSource | undefined => override.map.get(itemKey(kind, id)) ?? items.get(itemKey(kind, id));
  return ok({
    plugins,
    adapters,
    overrideFiles: override.files,
    reviewChecks: plugins.flatMap((plugin) => plugin.manifest.provides.reviewChecks.map((check) => ({ ...check, packageName: plugin.packageName }))),
    lookup,
    ids: (kind) => [...new Set([...override.map.values(), ...items.values()].filter((item) => item.kind === kind).map((item) => item.id))].sort(),
    find: (id) => plugins.find((plugin) => plugin.manifest.id === id) ?? plugins.find((plugin) => plugin.packageName === id),
    adaptersOf: (port) => adapters.filter((adapter) => adapter.port === port),
  });
}
