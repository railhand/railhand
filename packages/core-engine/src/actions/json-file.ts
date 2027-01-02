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

/** A state file whose content cannot be used. `file` is its full path. */
export class BrokenFileError extends OrchError {
  readonly file: string;

  constructor(file: string, problem: string) {
    super('permanent', `The file ${file} ${problem}`, { system: 'engine' });
    this.file = file;
  }
}

/**
 * Gives the value of a state file. With a list `broken`, a broken file is added to it and gives `fallback`. The caller must then
 * act only on the signals of a person, because `fallback` is not the content of the file. Without a list the read fails.
 */
export async function readOrBroken<T>(read: Promise<T>, fallback: T, broken: BrokenFileError[] | undefined): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (broken === undefined || !(error instanceof BrokenFileError)) throw error;
    broken.push(error);
    return fallback;
  }
}

/**
 * Reads a JSON file that the orchestrator wrote and checks it with `schema`. A missing file gives `undefined`.
 * A file that is not valid JSON, or has the wrong shape, throws a `BrokenFileError` (`permanent`) with the name of the file,
 * so a broken state file is never taken for an empty one.
 */
export async function readJsonFile<T>(file: string, schema: z.ZodType<T>): Promise<T | undefined> {
  const text = await readIfExists(file);
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new BrokenFileError(file, `is not valid JSON: ${errorMessage(error)}`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BrokenFileError(file, `has an unexpected content: ${parsed.error.message}`);
  return parsed.data;
}

/** A schema that accepts any JSON object and gives it the type `T`. Use it for a file that only this program writes. */
export function jsonObject<T>(): z.ZodType<T> {
  return z.custom<T>((value) => typeof value === 'object' && value !== null && !Array.isArray(value));
}
