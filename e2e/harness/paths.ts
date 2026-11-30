import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The root of the repository. */
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The `bin` of the `cli` package. The tests start it with `--conditions=source` (D-10). */
export const CLI_BIN = join(ROOT, 'packages', 'cli', 'src', 'bin.ts');

/** The folder of the test-only plugins (`plugins.dir`). */
export const PLUGINS_DIR = join(ROOT, 'e2e', 'plugins');

/** The folder of one fixture repository. */
export function repoFixture(name: string): string {
  return join(ROOT, 'fixtures', 'repos', name);
}

/** The folder of one scenario. */
export function scenarioDir(name: string): string {
  return join(ROOT, 'fixtures', 'scenarios', name);
}
