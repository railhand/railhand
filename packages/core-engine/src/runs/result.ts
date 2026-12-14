import { readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError, errorMessage } from '@railhand/core-api';
import type { OutputSchemaId } from '@railhand/core-api';
import type { ZodType } from 'zod';
import { isRegularFileInside } from '../platform/regular-file.ts';
import type { OutputOf, ResultExtraCheck, UnitSuccess } from './types.ts';

/** The name of the one output file of a run (AC-601.2). */
export const RESULT_FILE = 'result.json';

/** The most characters of an invalid result that go to a repair run. */
export const MAX_REPAIR_TEXT = 50_000;

/** The most bytes of `result.json` that are read. A bigger file is invalid. */
const MAX_RESULT_BYTES = 5_000_000;

/** The check of `result.json`. */
export type ResultCheck = { ok: true; value: unknown; text: string } | { ok: false; reason: 'missing' | 'invalid'; errors: string[]; text: string };

/** Runs the extra check of the caller on a valid result. A problem makes the result invalid, so the repair run gets the lines as errors (AC-601.3). */
export function withExtraCheck(check: ResultCheck, extra: ResultExtraCheck | undefined): ResultCheck {
  if (extra === undefined || !check.ok) return check;
  const problems = extra(check.value);
  return problems.length === 0 ? check : { ok: false, reason: 'invalid', errors: [...problems], text: check.text };
}

/** Reads `result.json` of a run directory and checks it with the schema of the prompt (AC-601.2). A link, a special file or a file over 5 MB is never read, because the agent can write the run directory. */
export async function readResult(runDir: string, schema: ZodType): Promise<ResultCheck> {
  const file = join(runDir, RESULT_FILE);
  if (!(await isRegularFileInside(runDir, file))) {
    return { ok: false, reason: 'missing', errors: [`The file ${RESULT_FILE} does not exist in the run directory`], text: '' };
  }
  if ((await stat(file)).size > MAX_RESULT_BYTES) {
    return { ok: false, reason: 'invalid', errors: [`${RESULT_FILE} is bigger than ${String(MAX_RESULT_BYTES)} bytes`], text: '' };
  }
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return { ok: false, reason: 'missing', errors: [`The file ${RESULT_FILE} does not exist in the run directory`], text: '' };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { ok: false, reason: 'invalid', errors: [`${RESULT_FILE} is not valid JSON: ${errorMessage(error)}`], text };
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data, text };
  const errors = parsed.error.issues.map((issue) => `${issue.path.length === 0 ? '(root)' : issue.path.map(String).join('.')}: ${issue.message}`);
  return { ok: false, reason: 'invalid', errors, text };
}

/** Keeps an invalid result next to the new one, so a person can see what the agent wrote. */
export async function keepInvalidResult(runDir: string): Promise<void> {
  await rename(join(runDir, RESULT_FILE), join(runDir, 'result.invalid.json')).catch(() => undefined);
}

/** The result of a successful unit with its type. It throws when the unit gave another output schema. */
export function resultAs<K extends OutputSchemaId>(unit: UnitSuccess, schema: K): OutputOf<K> {
  if (unit.outputSchema !== schema) {
    throw new OrchError('permanent', `The unit ${unit.unitId} gave the output schema ${unit.outputSchema}, not ${schema}`, { system: 'runs' });
  }
  return unit.result as OutputOf<K>;
}
