import type { Finding } from '@railhand/core-api';
import { collectDiff } from '../gates/diff.ts';
import { runGates } from '../gates/runner.ts';
import type { GateDeps, GateInput, GateResult, GateSettings, Violation } from '../gates/types.ts';
import type { GateProfile } from '../gates/types.ts';
import { plannedReviews } from '../runs/review-checks.ts';
import type { ReviewCheck } from '@railhand/core-api';
import type { GateReport, PullRequestGateRequest, PullRequestGateResult } from './services.ts';

/** What the diff checks of a review request need besides the request. */
export interface PullRequestGateSetup {
  deps: GateDeps;
  profile: GateProfile;
  settings: GateSettings;
  env: Record<string, string>;
  /** Paths from `overrides.md` (AC-408.2). */
  overridePaths?: readonly string[];
  reviewChecks: readonly ReviewCheck[];
  toReport: (result: GateResult) => GateReport;
}

function findingOf(violation: Violation, index: number): Finding {
  const where = violation.path === undefined ? {} : { location: { path: violation.path, ...(violation.line === undefined ? {} : { line: violation.line }) } };
  return { id: `G5-${String(index + 1)}`, severity: 'HIGH', ruleId: `GATE5-${violation.rule.toUpperCase()}`, ...where, quote: violation.detail, text: violation.detail, fix: 'Check the change and fix it, or explain why it is needed.' };
}

/**
 * The diff only checks of Gate 5 for a pull request (AC-320.3). The profile has no command, so no build, test or license program of the
 * pull request runs (AC-320.4). The secret scan, the protected paths, the deleted or skipped tests and a new dependency are checked on the diff.
 * Every violation becomes a `HIGH` finding that the review can post. The size of the diff is not limited and every path may change.
 */
export async function runPullRequestGates(setup: PullRequestGateSetup, input: PullRequestGateRequest): Promise<PullRequestGateResult> {
  const profile: GateProfile = { ...setup.profile, commands: {} };
  const gateInput: GateInput = {
    storyKey: input.storyKey,
    partNumber: 0,
    round: input.round,
    checkout: input.checkout,
    baseDir: input.baseDir,
    baseRef: input.baseRef,
    profile,
    settings: { ...setup.settings, gates: { ...setup.settings.gates, maxDiffLines: Number.MAX_SAFE_INTEGER } },
    plan: { part: 0, touches: ['**'], task: '' },
    others: [],
    changedModules: [],
    overridePaths: [...(setup.overridePaths ?? [])],
    testMode: 'fix',
    gates: [5],
    env: setup.env,
    specPart: '',
    repoKnowledge: '',
  };
  const results = await runGates(gateInput, setup.deps);
  const reports = results.map((result) => ({ ...setup.toReport(result), findings: (result.violations ?? []).map(findingOf) }));
  const diff = await collectDiff(input.checkout, input.baseRef);
  return { reports, planned: plannedReviews(setup.reviewChecks, diff.files.map((file) => file.path)) };
}
