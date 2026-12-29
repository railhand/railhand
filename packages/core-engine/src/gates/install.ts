import { createHash } from 'node:crypto';
import { lstat, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GateId } from '@railhand/core-api';
import { safeGit } from '../platform/safe-git.ts';
import { contentHash } from './format-changes.ts';
import { matchesAny } from './glob.ts';
import { loadPatterns } from './patterns.ts';
import { gateFromChecks, simpleGate } from './result.ts';
import { checkOfRun, excerptOfRun, hasCommand, runTool } from './tools.ts';
import type { ToolContext, ToolRun } from './tools.ts';
import type { GateResult } from './types.ts';

/** Where the state of the last good install is saved. In `.git` it is never a change of the part, and it is deleted with the checkout. */
const MARKER = join('.git', 'railhand-installed');

/** The state of a checkout for the install command: the command, and the names and the content of the build and lock files. */
async function stateOf(checkout: string, line: string): Promise<string> {
  const globs = (await loadPatterns()).dependencies.flatMap((entry) => entry.files);
  const listed = await safeGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: checkout });
  const files = [...new Set(listed.split('\0'))].filter((path) => path !== '' && matchesAny(globs, path)).sort();
  const hash = createHash('sha256').update(line);
  for (const path of files) hash.update(`\0${path}\0${await contentHash(checkout, path)}`);
  return hash.digest('hex');
}

/** The saved state. Only a regular file is read: an agent can write `.git`, and a FIFO would block the read. */
async function savedState(marker: string): Promise<string | undefined> {
  const isFile = await lstat(marker).then((info) => info.isFile(), () => false);
  return isFile ? readFile(marker, 'utf8') : undefined;
}

/**
 * Runs `commands.install` in a checkout of a part, when this state of the checkout has no good install yet (AC-401.6).
 * The state changes with a new checkout, a new command or a changed build or lock file. It gives the run when the command failed.
 * `signal` stops the command. Only call this for a checkout whose code may run, never for the checkout of a review request.
 */
export async function installDependencies(ctx: ToolContext, signal?: AbortSignal): Promise<ToolRun | undefined> {
  const line = ctx.profile.commands.install;
  if (!hasCommand(line)) return undefined;
  const marker = join(ctx.checkout, MARKER);
  if ((await savedState(marker)) === (await stateOf(ctx.checkout, line))) return undefined;
  // A command that fails can leave half of the dependencies, so the old state is not true any more.
  await rm(marker, { force: true });
  const run = await runTool(ctx, 'install', line, signal === undefined ? {} : { signal });
  if (run.kind !== 'ok') return run;
  // The state after the command, because the command may write a lock file. `wx` never writes through a link.
  await writeFile(marker, await stateOf(ctx.checkout, line), { flag: 'wx' });
  return undefined;
}

/** One line that says why the install failed. */
export function installFailure(run: ToolRun): string {
  return `commands.install failed (${run.reason}), so the dependencies of the checkout are not installed`;
}

/** The results of the gates that need the dependencies, when the install failed: the first one has the failure, the others did not run. */
export function installFailedGates(ctx: Pick<ToolContext, 'mask'>, run: ToolRun, gates: readonly GateId[]): GateResult[] {
  return gates.map((gate, index) =>
    index === 0
      ? gateFromChecks(gate, [{ ...checkOfRun('install', run), reason: installFailure(run) }], run.durationMs, [excerptOfRun(ctx, run)])
      : simpleGate(gate, 'NOT_VERIFIED', 'not run, because commands.install failed'),
  );
}
