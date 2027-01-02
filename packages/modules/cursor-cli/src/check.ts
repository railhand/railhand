import type { CheckResult, ModuleContext } from '@railhand/core-api';
import { parseVersion, resolveCommand } from './command.ts';
import { findUnknownFlags } from './flags.ts';
import type { CursorCliBlock } from './config.ts';

/** The flags that this CLI does not list. A help call that cannot run gives no answer, and the version check has already reported a broken command. */
async function unknownFlags(ctx: Pick<ModuleContext, 'exec'>, command: string, block: CursorCliBlock): Promise<string[]> {
  try {
    return await findUnknownFlags(ctx, command, block.extraArgs === undefined ? {} : { extraArgs: block.extraArgs });
  } catch {
    return [];
  }
}

/** What `doctor` says while the runs use the stored login, which keeps the home folder of the user (AC-1303.23). */
const STORED_LOGIN = 'The runs use your stored login of Cursor, so they also load your own rules, skills, hooks, plugins and MCP servers. Set cursorCli.authEnv to a variable with a Cursor API key, then each run has a private home folder';

/** The checks of `doctor` (AC-1303.23, AC-1307.6 and A-04). It writes nothing and starts no model run. */
export async function checkCursorCli(ctx: Pick<ModuleContext, 'exec' | 'secrets'>, block: CursorCliBlock): Promise<CheckResult> {
  const problems: string[] = [];
  if (block.authEnv !== undefined && (await ctx.secrets.get(block.authEnv)) === undefined) problems.push(`the environment variable ${block.authEnv} is empty or not set`);
  let version = 'unknown';
  let used = block.command;
  try {
    const found = await resolveCommand(ctx, block.command);
    used = found.command;
    if (found.result.exitCode === 0) version = parseVersion(found.result.stdout);
    else problems.push(`"${used} --version" failed with exit code ${String(found.result.exitCode)}`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    problems.push(`cannot start the Cursor CLI "${block.command}": ${reason}. Install the Cursor CLI (program "agent" or "cursor-agent") or set cursorCli.command`);
  }
  const ok = problems.length === 0;
  const message = ok ? `Cursor CLI ${version} is ready (program ${used}). Log in with "${used} login" if a run reports a login problem` : problems.join('. ');
  const warnings = ok && block.authEnv === undefined ? [STORED_LOGIN] : [];
  const unknown = ok ? await unknownFlags(ctx, used, block) : [];
  if (unknown.length > 0) warnings.push(`This Cursor CLI does not list the flag ${unknown.join(', ')} in its help. A run may fail. Update railhand, or remove the flag from cursorCli.extraArgs`);
  return { ok, message, ...(warnings.length === 0 ? {} : { warnings }) };
}
