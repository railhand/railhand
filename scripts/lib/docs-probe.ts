// Child process of the docs check (AC-2308.3). Run it with `node --conditions=source scripts/lib/docs-probe.ts core`
// or `node --conditions=source scripts/lib/docs-probe.ts module <path of the module folder>`.
// It imports the code of the workspace, so the check itself needs no build and no `--conditions` flag.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMMANDS } from '@railhand/core-engine';
import { z } from 'zod';
import { CoreConfigSchema } from '../../packages/core-engine/src/config/core-schema.ts';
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

const [kind, dir] = process.argv.slice(2);
const answer = kind === 'core' ? { coreKeys: schemaKeys(CoreConfigSchema), commands: COMMANDS.map((command) => command.name) } : await moduleKeys(dir ?? '');
process.stdout.write(JSON.stringify(answer));
