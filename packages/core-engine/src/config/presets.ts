import { errorMessage } from '@railhand/core-api';
import { posix, win32 } from 'node:path';
import { parse } from 'yaml';
import { expandConfigPath } from './paths.ts';
import type { Sources, Tree } from './merge.ts';
import { isTree, mergeLayer } from './merge.ts';
import type { ConfigError, FileReader, Result } from './types.ts';
import { fail, ok } from './types.ts';

/** Where `extends` is resolved. */
export interface ChainContext {
  files: FileReader;
  platform: NodeJS.Platform;
  home: string;
  /** Preset ID to file. When not set, an ID is not resolved, it is returned as `pendingId`. */
  presets?: Record<string, string>;
  step: number;
}

/** A merged chain of files. */
export interface Chain {
  merged: Tree;
  sources: Sources;
  /** The config files that were read, the leaf first. */
  files: string[];
  /** A preset ID of the bottom of the chain that is not resolved yet (AC-202.4 step 6). */
  pendingId?: string;
}

/** True when `extends` names a file and not a preset ID. */
export function isPathReference(value: string): boolean {
  return /[\\/]/.test(value) || value.startsWith('~') || value.startsWith('.') || /\.ya?ml$/.test(value);
}

function parseFile(path: string, text: string, step: number): Result<Tree, ConfigError> {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    return fail({ step, path, message: `The file is not valid YAML: ${errorMessage(error).split('\n')[0] ?? ''}` });
  }
  if (data === null || data === undefined) return ok({});
  if (!isTree(data)) return fail({ step, path, message: 'The file must hold a map of keys' });
  return ok(data);
}

function parentPath(reference: string, from: string, ctx: ChainContext): string {
  const api = ctx.platform === 'win32' ? win32 : posix;
  const expanded = expandConfigPath(reference, ctx.platform, ctx.home);
  return api.isAbsolute(expanded) ? expanded : api.join(api.dirname(from), expanded);
}

/**
 * Reads a file and the files that it extends (FR-205). The parent is merged first, the child wins.
 * Preset IDs are resolved only when `ctx.presets` is set.
 */
export function readChain(path: string, ctx: ChainContext, visited: string[] = []): Result<Chain, ConfigError> {
  if (visited.includes(path)) {
    return fail({ step: ctx.step, path, message: `extends cycle: ${[...visited, path].join(' -> ')}` });
  }
  const text = ctx.files.read(path);
  if (text === undefined) return fail({ step: ctx.step, path, message: `Config file not found: ${path}` });
  const parsed = parseFile(path, text, ctx.step);
  if (!parsed.ok) return parsed;
  const { extends: parent, ...own } = parsed.value;
  const chain: Chain = { merged: {}, sources: new Map(), files: [path] };
  if (parent !== undefined) {
    if (typeof parent !== 'string') return fail({ step: ctx.step, path: 'extends', message: 'extends must be a path or a preset ID', source: `file:${path}` });
    const base = resolveParent(parent, path, ctx, [...visited, path]);
    if (!base.ok) return base;
    chain.merged = base.value.merged;
    chain.sources = base.value.sources;
    chain.files.push(...base.value.files);
    if (base.value.pendingId !== undefined) chain.pendingId = base.value.pendingId;
  }
  mergeLayer(chain.merged, own, `file:${path}`, chain.sources);
  return ok(chain);
}

function resolveParent(reference: string, from: string, ctx: ChainContext, visited: string[]): Result<Chain, ConfigError> {
  if (isPathReference(reference)) return readChain(parentPath(reference, from, ctx), ctx, visited);
  if (ctx.presets === undefined) return ok({ merged: {}, sources: new Map(), files: [], pendingId: reference });
  const file = ctx.presets[reference];
  if (file === undefined) {
    return fail({ step: ctx.step, path: 'extends', message: `unknown preset ${reference}: no installed content pack has presets/${reference}.yaml`, source: `file:${from}` });
  }
  return readChain(file, ctx, visited);
}

/** Resolves a preset ID that was left open in step 2. The preset cannot set `modules` or `plugins.dir`. */
export function readPreset(id: string, ctx: ChainContext): Result<Chain, ConfigError> {
  const chain = resolveParent(id, '', { ...ctx, presets: ctx.presets ?? {} }, []);
  if (!chain.ok) return chain;
  const { merged } = chain.value;
  const plugins = merged.plugins;
  if (merged.modules !== undefined) return fail({ step: ctx.step, path: 'modules', message: `preset ${id} cannot set modules`, source: `file:${chain.value.files[0] ?? id}` });
  if (isTree(plugins) && plugins.dir !== undefined) {
    return fail({ step: ctx.step, path: 'plugins.dir', message: `preset ${id} cannot set plugins.dir`, source: `file:${chain.value.files[0] ?? id}` });
  }
  return chain;
}
