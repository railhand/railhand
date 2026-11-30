/** A plain map of config values. */
export type Tree = Record<string, unknown>;

/** Key path (joined with `.`) of a leaf value to its source label. A list is a leaf. */
export type Sources = Map<string, string>;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function dropSources(sources: Sources, path: string): void {
  const prefix = `${path}.`;
  for (const key of [...sources.keys()]) {
    if (key === path || key.startsWith(prefix)) sources.delete(key);
  }
}

/**
 * Puts the values of `layer` on top of `target` in place (AC-205.1): maps are merged key by key,
 * lists and scalars are replaced. Each leaf gets `label` as its source.
 */
export function mergeLayer(target: Tree, layer: Tree, label: string, sources: Sources, prefix = ''): void {
  for (const [key, value] of Object.entries(layer)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const path = prefix === '' ? key : `${prefix}.${key}`;
    const current = target[key];
    if (isTree(value) && Object.keys(value).length > 0) {
      if (!isTree(current)) {
        dropSources(sources, path);
        target[key] = {};
      }
      mergeLayer(target[key] as Tree, value, label, sources, path);
    } else {
      dropSources(sources, path);
      target[key] = clone(value);
      sources.set(path, label);
    }
  }
}

/** The source of a key path. It looks at the path and then at its parents (a list is one leaf). */
export function lookupSource(sources: Sources, path: readonly PropertyKey[]): string | undefined {
  const parts = path.map(String);
  for (let length = parts.length; length > 0; length--) {
    const found = sources.get(parts.slice(0, length).join('.'));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Sets a value at a key path inside `tree`, making the maps on the way. */
export function setPath(tree: Tree, path: readonly string[], value: unknown): void {
  let node = tree;
  for (const key of path.slice(0, -1)) {
    if (FORBIDDEN_KEYS.has(key)) return;
    if (!isTree(node[key])) node[key] = {};
    node = node[key] as Tree;
  }
  const last = path[path.length - 1];
  if (last !== undefined && !FORBIDDEN_KEYS.has(last)) node[last] = value;
}
