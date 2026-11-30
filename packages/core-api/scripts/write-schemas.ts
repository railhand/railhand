// Writes `schemas/<id>.schema.json` for each output schema. Run by `npm run build`:
//   node --conditions=source scripts/write-schemas.ts
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderAllSchemas } from './schema-files.ts';

const dir = join(import.meta.dirname, '..', 'schemas');
const files = renderAllSchemas();

await mkdir(dir, { recursive: true });
for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text, 'utf8');
for (const name of await readdir(dir)) {
  if (name.endsWith('.schema.json') && !(name in files)) await rm(join(dir, name));
}
console.log(`Wrote ${String(Object.keys(files).length)} JSON Schema files to ${dir}`);
