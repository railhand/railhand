import { join } from 'node:path';
import { z } from 'zod';
import { readJsonFile } from '../actions/json-file.ts';
import { atomicWrite } from '../platform/files.ts';
import type { BreakerState } from './types.ts';

/** The file in the work folder that keeps the circuit breakers, so a restart keeps an open breaker (AC-703.6, D-20). */
export const BREAKERS_FILE = 'breakers.json';

const BreakerStateSchema = z.object({
  system: z.string(),
  failures: z.number(),
  status: z.enum(['closed', 'open', 'half-open']),
  since: z.string().exactOptional(),
  testUnit: z.string().exactOptional(),
  testSince: z.string().exactOptional(),
});
const BreakerFileSchema = z.object({ schemaVersion: z.literal(1), breakers: z.array(z.unknown()) });

/** Reads the saved breakers. A missing file, a broken file, an unknown `schemaVersion` or a bad entry gives no breaker (they start closed). */
export async function readBreakers(workDir: string): Promise<BreakerState[]> {
  const file = await readJsonFile(join(workDir, BREAKERS_FILE), BreakerFileSchema).catch(() => undefined);
  return (file?.breakers ?? []).flatMap((entry) => {
    const state = BreakerStateSchema.safeParse(entry);
    return state.success ? [state.data] : [];
  });
}

/** Saves the breakers atomically. */
export async function writeBreakers(workDir: string, states: readonly BreakerState[]): Promise<void> {
  await atomicWrite(join(workDir, BREAKERS_FILE), `${JSON.stringify({ schemaVersion: 1, breakers: states })}\n`);
}
