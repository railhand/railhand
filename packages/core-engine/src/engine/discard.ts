import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { readJsonFile } from '../actions/json-file.ts';
import { outcomesDir } from '../actions/outcomes.ts';

const OutcomeHead = z.looseObject({ id: z.string(), ok: z.boolean() });

/**
 * Deletes the failed outcome of a unit that a stop or the kill switch ended. Then `decide` starts the unit again
 * (same round) when the stop is over, and the Team Lead never sees a failure that a person caused.
 * An outcome that is `ok` is kept. Returns the number of files that were deleted. A broken file is a `permanent` error with its name.
 */
export async function discardFailedOutcome(storyDir: string, unitId: string): Promise<number> {
  const dir = outcomesDir(storyDir);
  let deleted = 0;
  for (const name of (await readdir(dir).catch(() => [] as string[])).filter((entry) => entry.endsWith('.json'))) {
    const outcome = await readJsonFile(join(dir, name), OutcomeHead);
    if (outcome?.id === unitId && !outcome.ok) {
      await rm(join(dir, name), { force: true });
      deleted += 1;
    }
  }
  return deleted;
}
