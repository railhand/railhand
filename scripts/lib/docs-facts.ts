import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCapture } from './run.ts';

/** What the pages must say about the code (AC-2308.3). Each part is read only when a page needs it. */
export interface DocsFacts {
  /** The key paths of the core config schema. */
  coreKeys(): Promise<readonly string[]>;
  /** The commands that `railhand --help` lists, for example `knowledge refresh`. */
  commands(): Promise<readonly string[]>;
  /** The key paths of the config schema of the module in `packages/modules/<id>`. A folder without `src/index.ts` has none. */
  moduleKeys(id: string): Promise<readonly string[]>;
  /**
   * Runs `railhand config show` for a YAML text with all bundled modules and dummy values for the named
   * environment variables (AC-2308.4). Gives the error lines, none when the config passes.
   */
  checkConfig(yaml: string, envNames: readonly string[]): Promise<readonly string[]>;
}

interface CoreProbe {
  readonly coreKeys: readonly string[];
  readonly commands: readonly string[];
}

const PROBE = join(dirname(fileURLToPath(import.meta.url)), 'docs-probe.ts');
const TIMEOUT_MS = 2 * 60 * 1000;

async function runProbe(cwd: string, args: readonly string[]): Promise<unknown> {
  const result = await runCapture(process.execPath, ['--conditions=source', PROBE, ...args], cwd, { timeoutMs: TIMEOUT_MS });
  if (result.code !== 0) throw new Error(`The probe of the docs check failed with code ${String(result.code)}: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout.toString('utf8'));
}

/**
 * The facts of the real code. A child process of Node.js with the condition `source` reads the schemas and the command
 * table, so `npm run check:repo` needs no build. The core and the command table are read once, at the first use,
 * and each module has its own process. The modules are read from `<root>/packages/modules/<id>`.
 */
export function loadDocsFacts(root: string): DocsFacts {
  let core: Promise<CoreProbe> | undefined;
  const getCore = (): Promise<CoreProbe> => (core ??= runProbe(root, ['core']) as Promise<CoreProbe>);
  return {
    coreKeys: async () => (await getCore()).coreKeys,
    commands: async () => (await getCore()).commands,
    moduleKeys: async (id) => (await runProbe(root, ['module', join(root, 'packages', 'modules', id)])) as string[],
    checkConfig: async (yaml, envNames) => {
      const folder = await mkdtemp(join(tmpdir(), 'railhand-docs-config-'));
      try {
        const file = join(folder, 'config.yaml');
        await writeFile(file, `${yaml}\n`);
        const errors = (await runProbe(root, ['config', file, join(root, 'packages', 'cli'), ...envNames])) as string[];
        return errors.map((line) => line.replaceAll(file, 'the block'));
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  };
}
