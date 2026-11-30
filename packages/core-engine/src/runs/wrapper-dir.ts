import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { UnitRunnerDeps } from './run-types.ts';
import { findRealGit, writeWrappers } from './wrappers.ts';

/** The folder of the `git` and `gh` wrappers inside the work folder. */
export function wrapperDirOf(workDir: string): string {
  return join(workDir, 'sandbox-bin');
}

/**
 * Writes the wrappers (AC-606.3) and returns their folder. The real `git` is `deps.realGit`,
 * or the first `git` on the `PATH` of `deps.baseEnv`.
 */
export async function makeWrapperDir(deps: Pick<UnitRunnerDeps, 'workDir' | 'baseEnv' | 'realGit' | 'platform'>): Promise<string> {
  const dir = wrapperDirOf(deps.workDir);
  const realGit = deps.realGit ?? (await findRealGit(deps.baseEnv, dir, deps.platform));
  if (realGit === undefined) throw new OrchError('permanent', 'git was not found on PATH, so the agent sandbox cannot be made', { system: 'sandbox' });
  await writeWrappers(dir, deps.platform ?? process.platform, realGit);
  return dir;
}
