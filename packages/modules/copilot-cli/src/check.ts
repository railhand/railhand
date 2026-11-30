import type { CheckResult, ModuleContext } from '@railhand/core-api';
import type { CopilotCliBlock } from './config.ts';
import { parseVersion, VERSION_TIMEOUT_MS } from './runner.ts';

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
  return { ok, message: ok ? `Copilot CLI ${version} is ready` : problems.join('. ') };
}
