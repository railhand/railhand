import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { outputSchemas } from '../src/schemas/index.ts';

/** The file name of the JSON Schema of an output schema ID. */
export function schemaFileName(id: string): string {
  return `${id}.schema.json`;
}

/** The text of one JSON Schema file: pretty JSON with a final line break. */
export function renderSchema(schema: z.ZodType): string {
  return `${JSON.stringify(z.toJSONSchema(schema), null, 2)}\n`;
}

/** The text of every schema file, by file name. */
export function renderAllSchemas(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [id, schema] of Object.entries(outputSchemas)) files[schemaFileName(id)] = renderSchema(schema);
  return files;
}

/**
 * Compares a folder with the generated JSON Schema files (AC-104.3).
 * Returns the names of files that differ, are missing or are not expected.
 */
export async function findSchemaDrift(dir: string): Promise<string[]> {
  const expected = renderAllSchemas();
  const present = new Set((await readdir(dir)).filter((name) => name.endsWith('.schema.json')));
  const drift: string[] = [];
  for (const [name, text] of Object.entries(expected)) {
    if (!present.has(name) || (await readFile(join(dir, name), 'utf8')) !== text) drift.push(name);
  }
  for (const name of present) if (!(name in expected)) drift.push(name);
  return drift;
}
