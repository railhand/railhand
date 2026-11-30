import type { FileReader, LoadConfigInput } from '../../src/config/types.ts';

/** A file reader over a map of path to text. */
export function memoryFiles(files: Record<string, string>): FileReader {
  return { read: (path) => files[path] };
}

/** Input of `loadConfig` for a Linux system with the given files and env. */
export function input(
  files: Record<string, string> = {},
  env: Record<string, string> = {},
  extra: Partial<LoadConfigInput> = {},
): LoadConfigInput {
  return { args: [], env, platform: 'linux', home: '/home/j', files: memoryFiles(files), modules: {}, ...extra };
}

/** Input that reads `/c.yaml` through `RAILHAND_CONFIG`. */
export function withFile(yaml: string, env: Record<string, string> = {}, extra: Partial<LoadConfigInput> = {}): LoadConfigInput {
  return input({ '/c.yaml': yaml }, { RAILHAND_CONFIG: '/c.yaml', ...env }, extra);
}
