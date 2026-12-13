import type { CheckResult, ModuleContext } from '@railhand/core-api';
import type { CopilotCliBlock } from './config.ts';
import { findUnknownFlags } from './flags.ts';
import { parseVersion, VERSION_TIMEOUT_MS } from './runner.ts';

/** The flags that this CLI does not know. A probe that cannot run gives no answer, and the version check has already reported a broken command. */
async function unknownFlags(ctx: ModuleContext, block: CopilotCliBlock): Promise<string[]> {
  try {
    return await findUnknownFlags(ctx, block.command, { extraArgs: block.extraArgs, toolFlags: Object.fromEntries(Object.entries(block.toolFlags ?? {}).filter(([, list]) => list !== undefined)) });
  } catch {
    return [];
  }
}

/**
 * The checks of `doctor` (AC-1305.1). It writes nothing and does not call the network,
 * so it cannot tell whether the developer is logged in.
 */
export async function checkCopilotCli(ctx: ModuleContext, block: CopilotCliBlock): Promise<CheckResult> {
  const problems: string[] = [];
  let version = 'unknown';
  try {
    const result = await ctx.exec(block.command, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
    if (result.exitCode === 0) version = parseVersion(result.stdout);
    else problems.push(`"${block.command} --version" failed with exit code ${String(result.exitCode)}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    problems.push(`cannot start the copilot command "${block.command}": ${reason}. Install the GitHub Copilot CLI or set copilotCli.command`);
  }
  const ok = problems.length === 0;
  const message = ok ? `Copilot CLI ${version} is ready` : problems.join('. ');
  const unknown = ok ? await unknownFlags(ctx, block) : [];
  return { ok, message, ...(unknown.length === 0 ? {} : { warnings: [`This Copilot CLI does not know the flag ${unknown.join(', ')}. A run will fail. Update railhand, or remove the flag from copilotCli.extraArgs or copilotCli.toolFlags`] }) };
}
