import type { GateId } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { runGate2, runGate4 } from './commands.ts';
import type { CollectedDiff } from './diff.ts';
import { runGate3 } from './gate3.ts';
import { changedModulesOf } from './modules.ts';
import { runGate5 } from './gate5.ts';
import { installDependencies, installFailedGates } from './install.ts';
import { loadPatterns } from './patterns.ts';
import { runGate6 } from './review.ts';
import { simpleGate } from './result.ts';
import { collectGateDiff } from './test-sources.ts';
import type { GateDiff } from './test-sources.ts';
import type { ToolContext } from './tools.ts';
import type { GateDeps, GateInput, GateResult } from './types.ts';

const DEFAULT_GATES: readonly GateId[] = [2, 3, 4, 5, 6];
/** The gates that share the diff from before the tests (AC-405.1). Gate 5 reads its own diff (AC-408.9). */
const EARLY_DIFF_GATES: readonly GateId[] = [3, 6];

/** Reads the diff once for the gates that share it. A failure is kept and thrown for each user. */
function lazyDiff(input: GateInput): () => Promise<GateDiff> {
  let cached: Promise<GateDiff> | undefined;
  return () => {
    cached ??= collectGateDiff(input.checkout, input.baseRef);
    return cached;
  };
}

/** What the profile commands of this call run with. */
function toolContext(input: GateInput, deps: GateDeps): ToolContext {
  return { exec: deps.exec, clock: deps.clock, checkout: input.checkout, env: input.env, profile: input.profile, mask: (text) => deps.mask(text), ...(deps.gitGuard === undefined ? {} : { gitGuard: deps.gitGuard }) };
}

/**
 * Runs Gates 2 to 6 for one part and returns one `GateResult` per gate that ran, in gate order (FR-401).
 * Gates 2 to 5 always run (when asked for), so one call gives the whole picture. Gate 6 runs only when no gate of 2 to 5 is `FAILED` or `ERROR`.
 * The runner runs only the commands of the profile, adds no flag and writes no file in the checkout (AC-401.4).
 * Gates 0 and 1 have their own functions: `checkGate0` and `runGate1`.
 * Before Gates 2 to 4 it runs `commands.install` when the checkout needs it. When that fails, those gates do not run (AC-401.7).
 */
export async function runGates(input: GateInput, deps: GateDeps): Promise<GateResult[]> {
  const wanted = new Set(input.gates ?? DEFAULT_GATES);
  const ctx = toolContext(input, deps);
  const diff = lazyDiff(input);
  const results: GateResult[] = [];
  const needDependencies = ([2, 3, 4] as const).filter((gate) => wanted.has(gate));
  const broken = needDependencies.length === 0 ? undefined : await installDependencies(ctx, input.signal);
  if (broken !== undefined) {
    results.push(...installFailedGates(ctx, broken, needDependencies));
    for (const gate of needDependencies) wanted.delete(gate);
  }
  if (wanted.has(2)) results.push(await runGate2(ctx));
  // Read the diff here, after the formatter and before the tests, so the build output of the tests does not count for Gates 3 and 6.
  if (EARLY_DIFF_GATES.some((gate) => wanted.has(gate))) await diff().catch(() => undefined);
  if (wanted.has(3)) {
    results.push(
      await runGate3(ctx, {
        testMode: input.testMode,
        changedModules: await modulesOf(input, diff),
        newCodeCoverage: input.settings.gates.newCodeCoverage,
        maxCrap: input.settings.gates.maxCrap,
        readers: deps.coverage,
        diff,
      }),
    );
  }
  if (wanted.has(4)) results.push(await runGate4(ctx));
  if (wanted.has(5)) {
    const format = results.find((result) => result.gate === 2)?.changedFiles ?? [];
    // A new diff: the commit takes every file that git does not ignore, also a file that the tests wrote (AC-408.9).
    const commitDiff = (): Promise<GateDiff> => collectGateDiff(input.checkout, input.baseRef);
    results.push(await runGate5(ctx, { input, patterns: await loadPatterns(), formatChanged: [...(input.formatChanged ?? []), ...format], diff: commitDiff }));
  }
  if (wanted.has(6) && !results.some((result) => result.status === 'FAILED' || result.status === 'ERROR')) {
    results.push(await runReview(input, deps, diff, results));
  }
  return results;
}

/** The modules for `{module}`: the ones the caller gave, or the modules of the profile table that the diff changes (AC-404.2). */
async function modulesOf(input: GateInput, diff: () => Promise<CollectedDiff>): Promise<string[]> {
  const table = input.profile.modules ?? [];
  if (input.changedModules.length > 0 || table.length === 0) return input.changedModules;
  try {
    return changedModulesOf((await diff()).files.flatMap((file) => [file.path, ...(file.oldPath === undefined ? [] : [file.oldPath])]), table);
  } catch {
    return [];
  }
}

async function runReview(input: GateInput, deps: GateDeps, diff: () => Promise<CollectedDiff>, earlier: readonly GateResult[]): Promise<GateResult> {
  try {
    return await runGate6(input, { agents: deps.agents, diff: await diff(), earlier, clock: deps.clock, ...(deps.logger === undefined ? {} : { logger: deps.logger }) });
  } catch (error) {
    return simpleGate(6, 'ERROR', `cannot start the reviews: ${errorMessage(error)}`);
  }
}
