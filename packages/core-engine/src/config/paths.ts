import { posix, win32 } from 'node:path';
import { isTree } from './merge.ts';

/** Config keys of the core that hold a path (AC-201.3). The key path is joined with `.`. */
const CORE_PATH_KEYS = new Set(['workDir', 'plugins.dir', 'prompts.overrideDir', 'skills.overrideDir', 'repositories.roots', 'knowledge.knownFiles']);

/** A key of a module block holds a path when its name says so: `dir`, `...Dir`, `...Path`, `...File`, `...Files`, `...Roots`. */
const MODULE_PATH_KEY = /^dir$|(Dir|Path|File|Files|Roots)$/;

/** Turns `~` into the home folder and `/` into the separator of the system. */
export function expandConfigPath(value: string, platform: NodeJS.Platform, home: string): string {
  const api = platform === 'win32' ? win32 : posix;
  const separators = (text: string): string => (platform === 'win32' ? text.replaceAll('/', '\\') : text);
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return api.join(home, separators(value.slice(2)));
  return separators(value);
}

function expandValue(value: unknown, platform: NodeJS.Platform, home: string): unknown {
  if (typeof value === 'string') return expandConfigPath(value, platform, home);
  if (Array.isArray(value)) return value.map((item: unknown) => expandValue(item, platform, home));
  return value;
}

function walk(node: Record<string, unknown>, prefix: string, core: boolean, platform: NodeJS.Platform, home: string): void {
  for (const [key, value] of Object.entries(node)) {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    const isPath = core ? CORE_PATH_KEYS.has(path) : MODULE_PATH_KEY.test(key);
    if (isPath) node[key] = expandValue(value, platform, home);
    else if (isTree(value)) walk(value, path, core, platform, home);
    else if (Array.isArray(value) && !core) {
      for (const item of value) if (isTree(item)) walk(item, path, core, platform, home);
    }
  }
}

/**
 * Expands the path values of a checked config in place: the known core keys, and the keys of
 * module blocks whose name ends with `Dir`, `Path`, `File`, `Files` or `Roots` (or is `dir`).
 */
export function expandPathValues(config: Record<string, unknown>, coreKeys: readonly string[], platform: NodeJS.Platform, home: string): void {
  const core = new Set(coreKeys);
  const coreNode: Record<string, unknown> = {};
  for (const key of Object.keys(config)) {
    if (core.has(key)) coreNode[key] = config[key];
  }
  walk(coreNode, '', true, platform, home);
  for (const key of Object.keys(coreNode)) config[key] = coreNode[key];
  for (const [key, value] of Object.entries(config)) {
    if (!core.has(key) && isTree(value)) walk(value, key, false, platform, home);
  }
}
