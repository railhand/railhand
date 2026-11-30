import assert from 'node:assert/strict';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { outputSchemas } from '../src/index.ts';
import { findSchemaDrift, renderAllSchemas } from '../scripts/schema-files.ts';
import { tempDir } from './temp.ts';

const SCHEMAS_DIR = join(import.meta.dirname, '..', 'schemas');

test('TC-104 schemas-drift: every committed schema file equals the generated JSON Schema', async () => {
  const drift = await findSchemaDrift(SCHEMAS_DIR);
  assert.deepEqual(drift, [], `Run "npm run build -w @railhand/core-api". Files that differ: ${drift.join(', ')}`);
});

test('TC-104 schemas-drift: the folder has one file per output schema and no other file', async () => {
  const files = (await readdir(SCHEMAS_DIR)).sort();
  assert.deepEqual(files, Object.keys(outputSchemas).sort().map((id) => `${id}.schema.json`));
  const rendered = renderAllSchemas();
  assert.deepEqual(Object.keys(rendered).sort(), files);
});

test('TC-104 schemas-drift: a file changed by one character is named', async () => {
  const dir = await tempDir();
  await cp(SCHEMAS_DIR, dir, { recursive: true });
  const target = join(dir, 'findings.schema.json');
  await writeFile(target, (await readFile(target, 'utf8')).replace('"type"', '"typo"'));
  assert.deepEqual(await findSchemaDrift(dir), ['findings.schema.json']);
});

test('TC-104 schemas-drift: a missing file and a stray file are named', async () => {
  const dir = await tempDir();
  await cp(SCHEMAS_DIR, dir, { recursive: true });
  await rm(join(dir, 'plan.schema.json'));
  await writeFile(join(dir, 'old.schema.json'), '{}');
  assert.deepEqual((await findSchemaDrift(dir)).sort(), ['old.schema.json', 'plan.schema.json']);
});

test('TC-104 generated JSON Schema files are strict objects with a draft 2020-12 marker', () => {
  const rendered = renderAllSchemas();
  const parsed = JSON.parse(rendered['findings.schema.json'] ?? '') as { $schema: string; additionalProperties: boolean; required: string[] };
  assert.equal(parsed.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(parsed.additionalProperties, false);
  assert.deepEqual(parsed.required.sort(), ['findings', 'summary']);
});

test('TC-104 the build runs write-schemas first and the package ships the schemas folder', async () => {
  const manifest = JSON.parse(await readFile(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
    scripts: { build: string };
    files: string[];
  };
  assert.ok(manifest.scripts.build.startsWith('node --conditions=source scripts/write-schemas.ts && '));
  assert.ok(manifest.files.includes('schemas'));
});
