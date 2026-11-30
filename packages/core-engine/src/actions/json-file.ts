import { readFile } from 'node:fs/promises';
import { errorCode, errorMessage, OrchError } from '@railhand/core-api';
import { z } from 'zod';

async function readIfExists(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** Reads a text file. A missing file gives `fallback`. Any other error is thrown. */
export async function readTextOr(file: string, fallback: string): Promise<string> {
  return (await readIfExists(file)) ?? fallback;
}

/**
 * Reads a JSON file that the orchestrator wrote and checks it with `schema`. A missing file gives `undefined`.
 * A file that is not valid JSON, or has the wrong shape, throws a `permanent` error with the name of the file,
 * so a broken state file is never taken for an empty one.
 */
export async function readJsonFile<T>(file: string, schema: z.ZodType<T>): Promise<T | undefined> {
  const text = await readIfExists(file);
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new OrchError('permanent', `The file ${file} is not valid JSON: ${errorMessage(error)}`, { system: 'engine' });
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OrchError('permanent', `The file ${file} has an unexpected content: ${parsed.error.message}`, { system: 'engine' });
  return parsed.data;
}

/** A schema that accepts any JSON object and gives it the type `T`. Use it for a file that only this program writes. */
export function jsonObject<T>(): z.ZodType<T> {
  return z.custom<T>((value) => typeof value === 'object' && value !== null && !Array.isArray(value));
}
