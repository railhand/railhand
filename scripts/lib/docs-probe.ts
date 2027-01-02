// Child process of the docs check (AC-2308.3). Run it with `node --conditions=source scripts/lib/docs-probe.ts core`
// or `node --conditions=source scripts/lib/docs-probe.ts module <path of the module folder>`
// or `node --conditions=source scripts/lib/docs-probe.ts config <config file> <folder of the cli package> <variable names>`.
// It imports the code of the workspace, so the check itself needs no build and no `--conditions` flag.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMMANDS, main } from '@railhand/core-engine';
import { z } from 'zod';
import { CoreConfigSchema } from '../../packages/core-engine/src/config/core-schema.ts';
import { dummyEnv } from './docs-example.ts';
import { keyPaths } from './docs-keys.ts';

function schemaKeys(schema: z.ZodType): string[] {
  return keyPaths(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', reused: 'ref' }));
}

async function moduleKeys(dir: string): Promise<string[]> {
  const entry = join(dir, 'src', 'index.ts');
  if (!existsSync(entry)) return [];
  const loaded = (await import(pathToFileURL(entry).href)) as { default: { configSchema: z.ZodType } };
  return schemaKeys(loaded.default.configSchema);
}

/** A value `~/...` of a key `overrideDir`, in block or brace form. The group is the path below the home folder. */
const HOME_OVERRIDE_DIR = /\boverrideDir:\s*["']?~\/([^"'#,}\n]*[^"'#,}\s])/g;

/** The start needs each override folder, so the empty home folder of the check gets the ones that the example names. */
function makeOverrideDirs(file: string, home: string): void {
  for (const match of readFileSync(file, 'utf8').matchAll(HOME_OVERRIDE_DIR)) mkdirSync(join(home, match[1] ?? ''), { recursive: true });
}

/** Runs `railhand config show` for a file with all bundled modules and dummy variables. Gives the error lines. */
async function configErrors(file: string, distributionDir: string, names: readonly string[]): Promise<string[]> {
  const home = mkdtempSync(join(tmpdir(), 'railhand-docs-example-'));
  const out: string[] = [];
  const err: string[] = [];
  try {
    makeOverrideDirs(file, home);
    const env = { PATH: process.env.PATH ?? '', ...dummyEnv(names) };
    const io = { out: (text: string) => void out.push(text), err: (text: string) => void err.push(text) };
    const code = await main(['config', 'show', '--config', file], { io, env, home, platform: process.platform, distributionDir });
    if (code === 0) return [];
    const lines = (err.length > 0 ? err : out).flatMap((text) => text.split('\n')).filter((line) => line.trim() !== '');
    return lines.length > 0 ? lines : [`config show ended with exit code ${String(code)}`];
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const [kind, dir, distributionDir, ...names] = process.argv.slice(2);
let answer: unknown;
if (kind === 'core') answer = { coreKeys: schemaKeys(CoreConfigSchema), commands: COMMANDS.map((command) => command.name) };
else if (kind === 'config') answer = await configErrors(dir ?? '', distributionDir ?? '', names);
else answer = await moduleKeys(dir ?? '');
process.stdout.write(JSON.stringify(answer));
