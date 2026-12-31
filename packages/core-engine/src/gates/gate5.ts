import { errorMessage } from '@railhand/core-api';
import type { TestPatterns } from './patterns.ts';
import { gateFromChecks, simpleGate } from './result.ts';
import { checkSafety } from './safety.ts';
import { scanDiff } from './secrets.ts';
import type { GateDiff } from './test-sources.ts';
import { checkOfRun, excerptOfRun, hasCommand, runTool } from './tools.ts';
import type { ToolContext } from './tools.ts';
import type { CheckResult, GateInput, GateResult, Violation } from './types.ts';

/** What Gate 5 needs besides the tool context. */
export interface Gate5Options {
  input: Pick<GateInput, 'plan' | 'others' | 'settings' | 'overridePaths' | 'gitleaks'>;
  patterns: TestPatterns;
  /** Files that the format command changed, from an earlier call and from this one. */
  formatChanged: readonly string[];
  diff: () => Promise<GateDiff>;
}

async function licensesCheck(ctx: ToolContext): Promise<{ check: CheckResult; excerpt: string }> {
  const line = ctx.profile.commands.licenses;
  if (!hasCommand(line)) return { check: { id: 'licenses', status: 'NOT_VERIFIED', reason: 'no command in profile' }, excerpt: '' };
  const run = await runTool(ctx, 'licenses', line);
  return { check: checkOfRun('licenses', run), excerpt: excerptOfRun(ctx, run) };
}

/**
 * Gate 5 (FR-408): the diff rules, the secret scan with `gitleaks stdin` and, when the diff adds a dependency, `commands.licenses`.
 * A diff that cannot be read gives `ERROR`.
 */
export async function runGate5(ctx: ToolContext, options: Gate5Options): Promise<GateResult> {
  const started = ctx.clock.now().getTime();
  let diff: GateDiff;
  try {
    diff = await options.diff();
  } catch (error) {
    return simpleGate(5, 'ERROR', `cannot read the diff: ${errorMessage(error)}`);
  }
  const { input } = options;
  const safety = checkSafety(diff.files, ctx.profile, input.plan, input.others, {
    maxDiffLines: input.settings.gates.maxDiffLines,
    patterns: options.patterns,
    overridePaths: input.overridePaths ?? [],
    formatChanged: options.formatChanged,
    hasLicensesCommand: hasCommand(ctx.profile.commands.licenses),
    testSources: diff.testSources,
    uncompared: diff.uncompared,
  });
  const secrets = await scanDiff(ctx, diff, input.gitleaks ?? 'gitleaks');
  const checks = [...safety.checks.filter((check) => check.id !== 'licenses'), secrets.check];
  const excerpts = checks.map(() => '');
  if (safety.addsDependency === true) {
    const licenses = await licensesCheck(ctx);
    checks.push(licenses.check);
    excerpts.push(licenses.excerpt);
  }
  const violations: Violation[] = [...(safety.violations ?? []), ...secrets.violations];
  return gateFromChecks(5, checks, ctx.clock.now().getTime() - started, excerpts, {
    violations,
    conflicts: safety.conflicts ?? [],
    addsDependency: safety.addsDependency ?? false,
  });
}
