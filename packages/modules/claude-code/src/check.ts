import type { CheckResult, ModuleContext, RunMode } from '@railhand/core-api';
import type { ClaudeCodeBlock } from './config.ts';
import { findUnknownFlags } from './flags.ts';
import { parseVersion, VERSION_TIMEOUT_MS } from './runner.ts';

/** Modes in which the CLI cannot use a login of a person, so `authEnv` is required (AC-1302.1). */
export function needsAuthEnv(mode: RunMode): boolean {
  return mode === 'github-actions' || mode === 'service';
}

/** The variables that `claude` reads a credential from. */
const CREDENTIAL_NAMES = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN'];

/**
 * A warning when `authEnv` names a variable that `claude` does not read, because the module passes it under its own name.
 * It is not a failure, because a wrapper or a gateway may read another name.
 */
function authEnvWarnings(authEnv: string | undefined): string[] {
  if (authEnv === undefined || CREDENTIAL_NAMES.includes(authEnv)) return [];
  return [`claudeCode.authEnv names ${authEnv}, but claude reads a credential only from ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_AUTH_TOKEN. Use one of these names, unless your wrapper reads ${authEnv}`];
}

/** The flags that this CLI does not know. A probe that cannot run gives no answer, and the version check has already reported a broken command. */
async function unknownFlags(ctx: ModuleContext, block: ClaudeCodeBlock): Promise<string[]> {
  try {
    return await findUnknownFlags(ctx, block.command, { extraArgs: block.extraArgs });
  } catch {
    return [];
  }
}

/** The checks of `doctor` (AC-1302.1, AC-1302.2). It writes nothing. */
export async function checkClaudeCode(ctx: ModuleContext, block: ClaudeCodeBlock): Promise<CheckResult> {
  const problems: string[] = [];
  const allLocal = ctx.localModel !== undefined && ctx.localModel.roles === undefined;
  if (needsAuthEnv(ctx.mode) && !allLocal) {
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
  const message = ok ? `Claude Code ${version} is ready` : problems.join('. ');
  const unknown = ok ? await unknownFlags(ctx, block) : [];
  const warnings = allLocal ? [] : authEnvWarnings(block.authEnv);
  if (unknown.length > 0) warnings.push(`This Claude Code does not know the flag ${unknown.join(', ')}. A run will fail. Update railhand, or remove the flag from claudeCode.extraArgs`);
  return { ok, message, ...(warnings.length === 0 ? {} : { warnings }) };
}
