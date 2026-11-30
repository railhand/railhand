import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The folder of this package, the `distributionDir` of AC-1001.1. `moduleUrl` is the `import.meta.url`
 * of a file in `src/` or `dist/`, so the package folder is one level above it.
 */
export function distributionDirOf(moduleUrl: string): string {
  return resolve(dirname(fileURLToPath(moduleUrl)), '..');
}
