import { errorMessage } from '@railhand/core-api';
import { join } from 'node:path';
import type { ItemKind, ItemSource } from './items.ts';
import { findItemFile, frontMatterField, itemKey, listItems } from './items.ts';
import type { LoadedPlugin, StartError } from './types.ts';

/** One item before the checks of AC-210.3. */
interface Entry {
  kind: ItemKind;
  id: string;
  file: string;
  plugin: LoadedPlugin;
  replaces: boolean;
  fromPack: boolean;
}

const KINDS: { kind: ItemKind; list: 'prompts' | 'roles' | 'skills'; folder: string }[] = [
  { kind: 'prompt', list: 'prompts', folder: 'prompts' },
  { kind: 'role', list: 'roles', folder: 'roles' },
  { kind: 'skill', list: 'skills', folder: 'skills' },
];

function collect(plugin: LoadedPlugin, isPack: boolean, errors: StartError[]): Entry[] {
  const entries: Entry[] = [];
  const replaced = new Set(plugin.manifest.replaces);
  const listed = new Set<string>();
  for (const { kind, list, folder } of KINDS) {
    const ids = new Set(plugin.manifest.provides[list]);
    if (isPack) for (const item of listItems(join(plugin.dir, folder), kind)) ids.add(item.id);
    for (const id of ids) {
      listed.add(itemKey(kind, id));
      const file = findItemFile(plugin.dir, kind, id);
      if (file === undefined) {
        errors.push({ code: 'item-missing', package: plugin.packageName, message: `${plugin.packageName} names the ${kind} ${id} in its manifest, but the package has no file for it` });
      } else {
        entries.push({ kind, id, file, plugin, replaces: replaced.has(itemKey(kind, id)), fromPack: isPack });
      }
    }
  }
  for (const key of replaced) {
    if (!listed.has(key)) errors.push({ code: 'item-missing', package: plugin.packageName, message: `${plugin.packageName} replaces ${key}, but the package does not contain it` });
  }
  return entries;
}

function problems(key: string, group: Entry[]): StartError[] {
  const replacers = group.filter((entry) => entry.replaces);
  const others = group.filter((entry) => !entry.replaces);
  const names = (list: Entry[]): string => list.map((entry) => entry.plugin.packageName).join(' and ');
  const error = (code: string, message: string): StartError[] => [{ code, message }];
  if (replacers.length > 1) return error('item-replaced-twice', `${names(replacers)} both replace ${key}`);
  if (replacers.length === 1 && !others.some((entry) => entry.fromPack)) {
    const by = replacers[0]?.plugin.packageName ?? '';
    return [{ code: 'item-replace-missing', package: by, message: `${by} replaces ${key}, but the pack has no such item` }];
  }
  if (others.length > 1) return error('item-duplicate', `${key} is given by ${names(others)}. Use "replaces" in the manifest to replace an item`);
  const [replacer, original] = [replacers[0], others[0]];
  if (replacer !== undefined && original !== undefined && replacer.kind === 'prompt') {
    const schemaError = (message: string): StartError[] => [{ code: 'item-schema', package: replacer.plugin.packageName, message: `${replacer.plugin.packageName} replaces ${key}, but ${message}` }];
    try {
      const wanted = frontMatterField(original.file, 'outputSchema');
      const got = frontMatterField(replacer.file, 'outputSchema');
      if (wanted !== got) return schemaError(`it has another outputSchema (${String(got)} instead of ${String(wanted)})`);
    } catch (error) {
      return schemaError(`the YAML header of a prompt file cannot be read: ${errorMessage(error).split('\n')[0] ?? ''} (${replacer.file})`);
    }
  }
  return [];
}

/** Collects the items of all plugins, checks them (AC-210.3) and returns the winner of each item. */
export function collectItems(plugins: LoadedPlugin[], packName: string): { items: Map<string, ItemSource>; errors: StartError[] } {
  const errors: StartError[] = [];
  const groups = new Map<string, Entry[]>();
  for (const plugin of plugins) {
    const kind = plugin.manifest.kind;
    const isPack = kind === 'prompt-pack' && plugin.packageName === packName;
    if (kind === 'best-practices-pack' || (kind === 'prompt-pack' && !isPack)) continue;
    for (const entry of collect(plugin, isPack, errors)) {
      const key = itemKey(entry.kind, entry.id);
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
  }
  const items = new Map<string, ItemSource>();
  for (const [key, group] of groups) {
    errors.push(...problems(key, group));
    const winner = group.find((entry) => entry.replaces) ?? group[0];
    if (winner !== undefined) {
      items.set(key, { kind: winner.kind, id: winner.id, file: winner.file, origin: winner.fromPack ? 'pack' : 'plugin', packageName: winner.plugin.packageName });
    }
  }
  return { items, errors };
}
