import { statSync } from 'node:fs';
import type { Sources } from '../config/merge.ts';
import { isTree } from '../config/merge.ts';
import type { ConfigError } from '../config/types.ts';

/** What the check needs besides the config. */
export interface FolderCheck {
  /** The step of AC-202.4 that reports the error. */
  step: number;
  sources: Sources;
  expand: (path: string) => string;
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory(); // A link counts as what it points to.
  } catch {
    return false;
  }
}

/**
 * One error for each key `overrideDir` of the config whose folder does not exist (AC-210.54). Nothing is replaced by a
 * missing folder, so without this error a typing mistake in the path is not seen.
 */
export function overrideDirErrors(tree: unknown, check: FolderCheck, prefix = ''): ConfigError[] {
  if (!isTree(tree)) return [];
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    if (key !== 'overrideDir' || typeof value !== 'string') return overrideDirErrors(value, check, path);
    const folder = check.expand(value);
    if (isFolder(folder)) return [];
    const source = check.sources.get(path);
    const message = `The folder ${folder} does not exist or is not a folder. Create it or remove the key`;
    return [{ step: check.step, path, message, ...(source === undefined ? {} : { source }) }];
  });
}
