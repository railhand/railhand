import { parse } from 'yaml';
import type { z } from 'zod';
import type { Sources, Tree } from './merge.ts';
import { mergeLayer, setPath } from './merge.ts';
import { isStringSchema, recordValueOf, shapeOf } from './schema-walk.ts';
import type { ConfigError, Result } from './types.ts';
import { fail, ok } from './types.ts';

const PREFIX = 'RAILHAND__';

/** One environment variable that matched a key. */
export interface EnvEntry {
  envName: string;
  path: string[];
  value: unknown;
}

/** Options of `mapEnvEntries`. */
export interface MapEnvOptions {
  /** Variables that match no core key are not errors, they wait for step 8 (`deferred`). */
  lenient?: boolean;
  /** Known keys of a map that is walked, by key path joined with `.` (for example `roles`). */
  recordKeys?: Record<string, string[]>;
}

/** The result of `mapEnvEntries`. */
export interface EnvMapping {
  entries: EnvEntry[];
  /** Variables for step 8, with their text. */
  deferred: Record<string, string>;
  errors: ConfigError[];
}

const normalize = (text: string): string => text.toLowerCase().replaceAll('_', '').replaceAll('-', '');

type Resolved = { path: string[]; leaf: z.ZodType } | { problem: 'none' | 'ambiguous' };

type Picked = { key: string } | { problem: 'none' | 'ambiguous' };

function pick(keys: string[], segment: string): Picked {
  const found = keys.filter((key) => normalize(key) === normalize(segment));
  if (found.length > 1) return { problem: 'ambiguous' };
  const [key] = found;
  return key === undefined ? { problem: 'none' } : { key };
}

function resolve(schema: z.ZodType, segments: string[], options: MapEnvOptions, path: string[]): Resolved {
  const [segment, ...rest] = segments;
  if (segment === undefined) return { path, leaf: schema };
  const shape = shapeOf(schema);
  const recordValue = recordValueOf(schema);
  const known = options.recordKeys?.[path.join('.')];
  let keys: string[] = [];
  if (shape !== undefined) keys = Object.keys(shape);
  else if (recordValue !== undefined && known !== undefined) keys = known;
  const picked = pick(keys, segment);
  if ('problem' in picked) return picked;
  const { key } = picked;
  const next = shape?.[key] ?? recordValue;
  if (next === undefined) return { problem: 'none' };
  return resolve(next, rest, options, [...path, key]);
}

/**
 * Parses the text as YAML. A key of type string keeps the text when YAML reads it as another scalar, so a page ID
 * such as `1234567890` or the text `true` stays a string (AC-204.2).
 */
function parseValue(name: string, text: string, leaf: z.ZodType): Result<unknown, ConfigError> {
  try {
    const parsed = parse(text) as unknown;
    const scalar = typeof parsed === 'number' || typeof parsed === 'boolean';
    return ok(scalar && isStringSchema(leaf) ? text.trim() : parsed);
  } catch {
    return fail({ step: 3, path: name, message: 'The value is not valid YAML', source: `env:${name}` });
  }
}

/** The variables with the prefix, without the empty ones (AC-204.4), in name order. */
function candidates(env: Record<string, string | undefined>, platform: NodeJS.Platform): [string, string][] {
  const list: [string, string][] = [];
  for (const [name, text] of Object.entries(env)) {
    const head = name.slice(0, PREFIX.length);
    const matches = platform === 'win32' ? head.toUpperCase() === PREFIX : head === PREFIX;
    if (matches && text !== undefined && text.trim() !== '') list.push([name, text]);
  }
  return list.sort(([a], [b]) => a.localeCompare(b));
}

/**
 * Maps `RAILHAND__<PATH>` variables to config keys (FR-204) by walking `schema`. Names are compared
 * without case, `_` and `-`. Each value is parsed as YAML.
 */
export function mapEnvEntries(
  env: Record<string, string | undefined>,
  schema: z.ZodType,
  platform: NodeJS.Platform,
  options: MapEnvOptions = {},
): EnvMapping {
  const result: EnvMapping = { entries: [], deferred: {}, errors: [] };
  const seen = new Map<string, string>();
  for (const [name, text] of candidates(env, platform)) {
    const segments = name.slice(PREFIX.length).split('__');
    const resolved = segments.some((part) => part === '') ? ({ problem: 'none' } as const) : resolve(schema, segments, options, []);
    if ('problem' in resolved) {
      const top = segments[0] ?? '';
      const deferred = options.lenient === true && ('problem' in pick(Object.keys(shapeOf(schema) ?? {}), top) || normalize(top) === 'roles');
      if (deferred) result.deferred[name] = text;
      else result.errors.push({ step: 3, path: name, message: `No config key matches this variable (${resolved.problem})`, source: `env:${name}` });
      continue;
    }
    const joined = resolved.path.join('.');
    const earlier = seen.get(joined);
    if (earlier !== undefined) {
      result.errors.push({ step: 3, path: name, message: `Sets the same key as ${earlier}`, source: `env:${name}` });
      continue;
    }
    seen.set(joined, name);
    const value = parseValue(name, text, resolved.leaf);
    if (value.ok) result.entries.push({ envName: name, path: resolved.path, value: value.value });
    else result.errors.push(value.error);
  }
  return result;
}

/** Puts the values of the environment entries on top of `target`. Each value gets `env:<NAME>` as its source. */
export function applyEnvEntries(target: Tree, entries: readonly EnvEntry[], sources: Sources): void {
  for (const entry of entries) {
    const layer: Tree = {};
    setPath(layer, entry.path, entry.value);
    mergeLayer(target, layer, `env:${entry.envName}`, sources);
  }
}
