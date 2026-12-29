import { join } from 'node:path';
import { timeoutMs } from '../gates/tools.ts';
import { exec } from '../platform/exec.ts';
import { buildAgentEnv } from '../runs/sandbox.ts';
import { assertApproved } from './approved-profile.ts';
import type { Profile } from './profile.ts';
import type { CommandResult, CommandRunner, KnowledgeContext } from './types.ts';

/**
 * The default runner of profile commands: `exec` with an argument list and no shell.
 * A program that starts with `./` is a file of the repository, such as `./mvnw`, so it is looked for in `cwd` (like Gate 3 does).
 */
export const defaultCommandRunner: CommandRunner = async (argv, options) => {
  const [name = '', ...args] = argv;
  const program = name.startsWith('./') || name.startsWith('.\\') ? join(options.cwd, name) : name;
  const result = await exec(program, args, { cwd: options.cwd, env: options.env, timeoutMs: options.timeoutMs, ...(options.signal === undefined ? {} : { signal: options.signal }) });
  return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}`.trim(), timedOut: result.timedOut };
};

/** The env of a profile command: the sandbox allowlist plus the profile `env`. An empty value uses the current value. */
export function commandEnv(ctx: KnowledgeContext, profile: Profile): Record<string, string> {
  const base = ctx.options.baseEnv;
  const profileEnv: Record<string, string> = {};
  for (const [name, value] of Object.entries(profile.env)) {
    const resolved = value === '' ? (base[name] ?? '') : value;
    if (resolved !== '') profileEnv[name] = resolved;
  }
  return buildAgentEnv(base, { profileEnv, ...ctx.options.envAllow });
}

/**
 * Runs one profile command in `source/`. It refuses a profile that is not approved (D-27, AC-512.2).
 * `key` names the command in `timeouts` of the profile, so the check gives it the same time as the gates do.
 */
export async function runProfileCommand(ctx: KnowledgeContext, profile: Profile, key: string, argv: string[]): Promise<CommandResult> {
  await assertApproved(ctx.dir, profile);
  const run = ctx.options.runCommand ?? defaultCommandRunner;
  return run(argv, { cwd: ctx.sourceDir, env: commandEnv(ctx, profile), timeoutMs: timeoutMs(profile, key), ...(ctx.signal === undefined ? {} : { signal: ctx.signal }) });
}

/** The last lines of the output of a failed command, masked, for `fix-profile` (AC-504.3). */
export function excerptOf(ctx: KnowledgeContext, output: string): string {
  // Mask the whole output before the cut. A secret that the cut divides does not match any more and would stay in the text (AC-804.2).
  const safe = ctx.options.mask === undefined ? output : ctx.options.mask(output);
  return safe.split('\n').slice(-60).join('\n').slice(-6000);
}
