import type { CheckResult, ModuleContext } from '@railhand/core-api';
import type { PiBlock } from './config.ts';
import { findUnknownFlags } from './flags.ts';
import { parseVersion, VERSION_TIMEOUT_MS } from './runner.ts';
import { shellSettingsWarnings } from './user-settings.ts';

/** The flags that this CLI does not list. A help call that cannot run gives no answer, and the version check has already reported a broken command. */
async function unknownFlags(ctx: ModuleContext, block: PiBlock): Promise<string[]> {
  try {
    return await findUnknownFlags(ctx, block.command, { extraArgs: block.extraArgs });
  } catch {
    return [];
  }
}

/** The checks of `doctor` (AC-1311.4, AC-1311.5). It writes nothing and starts no model run. */
export async function checkPi(ctx: ModuleContext, block: PiBlock): Promise<CheckResult> {
  const problems: string[] = [];
  if (block.authEnv !== undefined && (await ctx.secrets.get(block.authEnv)) === undefined) {
    problems.push(`the environment variable ${block.authEnv} is empty or not set`);
  }
  let version = 'unknown';
  try {
    const result = await ctx.exec(block.command, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
    if (result.exitCode === 0) version = parseVersion(result.stdout);
    else problems.push(`"${block.command} --version" failed with exit code ${String(result.exitCode)}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    problems.push(`cannot start the pi command "${block.command}": ${reason}. Install pi or set pi.command`);
  }
  const ok = problems.length === 0;
  const message = ok ? `pi ${version} is ready` : problems.join('. ');
  const warnings = await shellSettingsWarnings(ctx, block);
  const unknown = ok ? await unknownFlags(ctx, block) : [];
  if (unknown.length > 0) warnings.push(`This pi does not list the flag ${unknown.join(', ')} in its help. A run may fail. Update railhand, or remove the flag from pi.extraArgs`);
  return { ok, message, ...(warnings.length === 0 ? {} : { warnings }) };
}
