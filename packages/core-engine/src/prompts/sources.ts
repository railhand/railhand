import { join } from 'node:path';
import type { ItemKind } from '../plugins/items.ts';
import { listItems } from '../plugins/items.ts';
import type { Registry, RegistryConfig } from '../plugins/registry.ts';
import type { DuplicateItem, PromptSources } from './store.ts';

/** The pack folder name of each kind of item. */
const FOLDERS: Record<ItemKind, string> = { prompt: 'prompts', role: 'roles', skill: 'skills' };

function duplicatesIn(root: string, kind: ItemKind): DuplicateItem[] {
  const byId = new Map<string, string[]>();
  for (const item of listItems(root, kind)) byId.set(item.id, [...(byId.get(item.id) ?? []), item.file]);
  return [...byId].filter(([, files]) => files.length > 1).map(([id, files]) => ({ id, files: files.sort() }));
}

/**
 * Makes the sources of the prompt store from the registry of the plugin loader (FR-210).
 * The lookup order comes from the registry. A file name that is used twice in one pack,
 * plugin or override folder is a duplicate (AC-603.1). Different folders are a matter of `replaces`.
 */
export function registrySources(registry: Registry, config: RegistryConfig): PromptSources {
  const overrideDirs: Record<ItemKind, string | undefined> = { prompt: config.prompts.overrideDir, role: undefined, skill: config.skills.overrideDir };
  return {
    lookup: (kind, id) => registry.lookup(kind, id),
    ids: (kind) => registry.ids(kind),
    duplicates(kind) {
      const roots = [overrideDirs[kind], ...registry.plugins.map((plugin) => join(plugin.dir, FOLDERS[kind]))];
      return roots.flatMap((root) => (root === undefined ? [] : duplicatesIn(root, kind)));
    },
    packOf(source) {
      const plugin = registry.plugins.find((entry) => entry.packageName === source.packageName);
      if (plugin === undefined) return { name: source.origin === 'override' ? 'override' : 'unknown', version: '0.0.0' };
      return { name: plugin.packageName, version: plugin.version };
    },
  };
}
