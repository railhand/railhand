import { changedBetween, snapshotChanges } from './format-changes.ts';
import { gateFromChecks } from './result.ts';
import { checkOfRun, excerptOfRun, hasCommand, missingCommand, runTool } from './tools.ts';
import type { ToolContext } from './tools.ts';
import type { CheckResult, GateResult } from './types.ts';

/** Runs one command of the profile as a check. A missing command is `NOT_VERIFIED` (AC-401.2). */
async function commandCheck(ctx: ToolContext, key: 'format' | 'lint' | 'architecture'): Promise<{ check: CheckResult; excerpt: string }> {
  const line = ctx.profile.commands[key];
  if (!hasCommand(line)) return { check: missingCommand(key), excerpt: '' };
  const run = await runTool(ctx, key, line);
  return { check: checkOfRun(key, run), excerpt: excerptOfRun(ctx, run) };
}

/**
 * Gate 2 (FR-403): `commands.format` and then `commands.lint` in the checkout. A non-zero exit code is `FAILED`.
 * The files that the format command changed are in `changedFiles`, so the orchestrator commits them with the part (AC-403.2).
 */
export async function runGate2(ctx: ToolContext): Promise<GateResult> {
  const started = ctx.clock.now().getTime();
  const hasFormat = hasCommand(ctx.profile.commands.format);
  const before = hasFormat ? await snapshotChanges(ctx.checkout) : undefined;
  const format = await commandCheck(ctx, 'format');
  const changed = before === undefined ? [] : changedBetween(before, await snapshotChanges(ctx.checkout));
  const lint = await commandCheck(ctx, 'lint');
  const elapsed = ctx.clock.now().getTime() - started;
  return gateFromChecks(2, [format.check, lint.check], elapsed, [format.excerpt, lint.excerpt], { changedFiles: changed });
}

/** Gate 4 (FR-407): `commands.architecture`. A non-zero exit code is `FAILED`. */
export async function runGate4(ctx: ToolContext): Promise<GateResult> {
  const started = ctx.clock.now().getTime();
  const result = await commandCheck(ctx, 'architecture');
  return gateFromChecks(4, [result.check], ctx.clock.now().getTime() - started, [result.excerpt]);
}
