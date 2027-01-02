import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import type { PiBlock } from './config.ts';

/** The settings of `pi` that change its shell tool. */
const SHELL_KEYS = ['shellPath', 'shellCommandPrefix'] as const;

/** `z.object` drops every other key, so no other setting of the user is kept (AC-1311.6). Only the presence of a key counts. */
const SettingsSchema = z.object({ shellPath: z.unknown().optional(), shellCommandPrefix: z.unknown().optional() });

/** The shell settings that the file sets, or `undefined` when the file is there and is not readable as a JSON object. */
async function shellKeys(file: string): Promise<string[] | undefined> {
  try {
    const settings = SettingsSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    return SHELL_KEYS.filter((key) => settings[key] !== undefined);
  } catch (error) {
    // The error is never reported, because the JSON parser quotes the text of the file (AC-1311.6).
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? [] : undefined;
  }
}

/**
 * The warning of `doctor` about the settings of the user that reach the shell tool (AC-1311.5). A run without `pi.authEnv` and
 * without a local model uses `~/.pi/agent`, where the login of the user is, so `pi` also reads the `settings.json` there. No flag
 * turns that off, and `agent.loadUserSettings` does not change it. Nothing else in that folder is opened.
 */
export async function shellSettingsWarnings(ctx: Pick<ModuleContext, 'paths' | 'localModel'>, block: PiBlock): Promise<string[]> {
  const allLocal = ctx.localModel !== undefined && ctx.localModel.roles === undefined;
  if (block.authEnv !== undefined || allLocal) return [];
  const keys = await shellKeys(join(ctx.paths.home, '.pi', 'agent', 'settings.json'));
  if (keys === undefined) {
    return ['Cannot read ~/.pi/agent/settings.json as a JSON object. A run without pi.authEnv and without a local model reads this file, so check that it sets no shellPath and no shellCommandPrefix'];
  }
  if (keys.length === 0) return [];
  const names = keys.join(' and ');
  return [`~/.pi/agent/settings.json sets ${names}. A run without pi.authEnv and without a local model reads this file, also when agent.loadUserSettings is false. So your shell setup can reach the shell tool of a run, and the real git can then come before the git wrapper. Remove ${names} there, or set pi.authEnv and pi.provider so that each run has its own agent folder`];
}
