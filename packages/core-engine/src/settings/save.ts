import { createHash } from 'node:crypto';
import { access, constants, lstat, readFile } from 'node:fs/promises';
import type { RunMode, SettingsTarget } from '@railhand/core-api';
import type { LoadedConfig } from '../config/types.ts';
import { atomicWrite } from '../platform/files.ts';
import type { SettingsFiles } from './host.ts';
import { variablesOf } from './target.ts';

/** The note of a good Save (AC-216.5). It never says that the change is active. */
export function savedNote(file: string): string {
  return `Saved to ${file}. Restart railhand to use it.`;
}

/** The SHA-256 of a file as hex text (AC-216.2). */
export function fileHashOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The file access of the host on the real file system. */
export const nodeSettingsFiles: SettingsFiles = {
  read: (path) => readFile(path, 'utf8').catch(() => undefined),
  async lstat(path) {
    const info = await lstat(path).catch(() => undefined);
    if (info === undefined) return undefined;
    return { kind: info.isSymbolicLink() ? 'link' : info.isFile() ? 'file' : 'other', mode: info.mode };
  },
  access: (path) =>
    access(path, constants.W_OK).then(
      () => true,
      () => false,
    ),
  writeFileAtomic: (path, text, options) => atomicWrite(path, text, options),
};

/** What the availability check needs. */
export interface SaveCheckDeps {
  mode: RunMode;
  loaded: LoadedConfig;
  files: SettingsFiles;
}

/** Save is possible and the file mode is known, or it is not and the reason is plain words (AC-216.1). */
export type SaveAvailability = { available: true; mode: number } | { available: false; reason: string };

/**
 * Checks the conditions of AC-216.1 in this order: the mode, the file, a link, the write permission, and the variables that set
 * a changed path. `paths` are the changed paths and are empty while they are not known (`open` and `run`).
 */
export async function saveAvailability(deps: SaveCheckDeps, paths: readonly (readonly string[])[]): Promise<SaveAvailability> {
  const file = deps.loaded.configPath;
  if (deps.mode !== 'local') return { available: false, reason: 'Save works only in local mode. Copy the YAML into the config of your deployment' };
  const info = await deps.files.lstat(file);
  if (info === undefined) return { available: false, reason: `The config file ${file} does not exist yet` };
  if (info.kind === 'link') return { available: false, reason: `The config file ${file} is a link` };
  if (info.kind === 'other') return { available: false, reason: `The config file ${file} is not a regular file` };
  if (!(await deps.files.access(file))) return { available: false, reason: `The process may not write ${file}` };
  for (const path of paths) {
    const [name] = variablesOf(deps.loaded.sources, path);
    if (name !== undefined) return { available: false, reason: `The variable ${name} sets a value in this block` };
  }
  return { available: true, mode: info.mode & 0o777 };
}

/** The `save` field of a target. */
export function saveField(availability: SaveAvailability): SettingsTarget['save'] {
  return availability.available ? { available: true } : { available: false, reason: availability.reason };
}
