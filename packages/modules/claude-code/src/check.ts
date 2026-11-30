import type { CheckResult, ModuleContext, RunMode } from '@railhand/core-api';
import type { ClaudeCodeBlock } from './config.ts';
import { parseVersion, VERSION_TIMEOUT_MS } from './runner.ts';

/** Modes in which the CLI cannot use a login of a person, so `authEnv` is required (AC-1302.1). */
export function needsAuthEnv(mode: RunMode): boolean {
  return mode === 'github-actions' || mode === 'service';
}

/** The checks of `doctor` (AC-1302.1, AC-1302.2). It writes nothing. */
export async function checkClaudeCode(ctx: ModuleContext, block: ClaudeCodeBlock): Promise<CheckResult> {
  const problems: string[] = [];
  if (needsAuthEnv(ctx.mode)) {
    if (block.authEnv === undefined) problems.push(`claudeCode.authEnv is required in mode ${ctx.mode}`);
    else if ((await ctx.secrets.get(block.authEnv)) === undefined) problems.push(`the environment variable ${block.authEnv} is empty or not set`);
  }
  let version = 'unknown';
  try {
    const result = await ctx.exec(block.command, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
    if (result.exitCode === 0) version = parseVersion(result.stdout);
    else problems.push(`"${block.command} --version" failed with exit code ${String(result.exitCode)}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    problems.push(`cannot start the claude command "${block.command}": ${reason}. Install Claude Code or set claudeCode.command`);
  }
  const ok = problems.length === 0;
  return { ok, message: ok ? `Claude Code ${version} is ready` : problems.join('. ') };
}
