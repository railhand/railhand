import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from '@railhand/core-api';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';

/** The file in the work folder that keeps the kill switch, so it survives a restart (AC-703.7, AC-813.1). */
export const KILL_SWITCH_FILE = 'kill-switch.json';

/** What the file holds: the state and who set it. */
export interface KillSwitchState {
  on: boolean;
  user: string;
  /** UTC time. */
  time: string;
}

const KillSwitchFile = z.object({
  schemaVersion: z.literal(1),
  on: z.boolean(),
  user: z.string().default(''),
  time: z.string().default(''),
});

/** The state for a file that cannot be used. A safety stop must fail closed (D-20), so it is ON until a person sets it. */
const UNUSABLE: KillSwitchState = { on: true, user: '', time: '' };

/**
 * Reads the saved kill switch. A missing file gives `undefined`, so the value of the config is used.
 * A file that cannot be read or understood (broken JSON, another `schemaVersion`, a wrong shape) turns the kill switch on.
 * Setting it off in the web page writes a good file again.
 */
export async function readKillSwitch(workDir: string): Promise<KillSwitchState | undefined> {
  let text: string;
  try {
    text = await readFile(join(workDir, KILL_SWITCH_FILE), 'utf8');
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? undefined : UNUSABLE;
  }
  try {
    const parsed = KillSwitchFile.safeParse(JSON.parse(text));
    return parsed.success ? { on: parsed.data.on, user: parsed.data.user, time: parsed.data.time } : UNUSABLE;
  } catch {
    return UNUSABLE;
  }
}

/** Saves the kill switch atomically. */
export async function writeKillSwitch(workDir: string, state: KillSwitchState): Promise<void> {
  await atomicWrite(join(workDir, KILL_SWITCH_FILE), `${JSON.stringify({ schemaVersion: 1, ...state })}\n`);
}
