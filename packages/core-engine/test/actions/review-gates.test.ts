import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { runPullRequestGates } from '../../src/engine/review-gates.ts';
import type { PullRequestGateSetup } from '../../src/engine/review-gates.ts';
import { toReport } from '../../src/engine/gate-adapter.ts';
import { at, FakeExec, gateDeps, makeRepo, writeFiles } from '../gates/helpers.ts';
import { runGit } from '@railhand/core-testkit';

const CHECK = { id: 'kt-check', description: 'd', prompt: 'review-kotlin', role: 'quality-engineer', appliesTo: ['**/*.kt'] };

function setup(exec: FakeExec, patch: Partial<PullRequestGateSetup> = {}): PullRequestGateSetup {
  return {
    deps: gateDeps({ exec: exec.fn }),
    profile: { commands: { build: 'make build', fastTest: 'make test', licenses: 'make licenses' }, protectedPaths: ['infra/'] },
    settings: { gates: CoreConfigSchema.parse({}).gates, maxFixRounds: 3 },
    env: { PATH: process.env.PATH ?? '' },
    reviewChecks: [CHECK],
    toReport,
    ...patch,
  };
}

async function repoWithPullRequest(t: Parameters<typeof makeRepo>[0], files: Record<string, string>): Promise<string> {
  const repo = await makeRepo(t);
  await writeFiles(repo, files);
  await runGit(['add', '-A'], { cwd: repo });
  await runGit(['commit', '-m', 'pr'], { cwd: repo });
  return repo;
}

test('TC-338 the diff checks run only the secret scan and no program of the profile, and the plan has the applying review checks', async (t) => {
  const repo = await repoWithPullRequest(t, { 'src/B.kt': 'class B\n' });
  const exec = new FakeExec();
  const result = await runPullRequestGates(setup(exec), { storyKey: 'AB-1', round: 1, checkout: repo, baseDir: repo, baseRef: 'HEAD~1', repository: 'github:o/r' });
  assert.deepEqual(exec.calls.map((call) => call.program), ['gitleaks']);
  assert.equal(result.reports.length, 1);
  assert.equal(at(result.reports, 0).gate, 5);
  assert.equal(at(result.reports, 0).status, 'PASSED');
  assert.deepEqual(result.planned.map((entry) => entry.id), ['review-code-spec', 'review-code-standards', 'kt-check']);
});

test('TC-338 a protected path in the pull request is a HIGH finding with the path, and a big diff does not fail', async (t) => {
  const lines = Array.from({ length: 3000 }, (_, index) => `line ${String(index)}`).join('\n');
  const repo = await repoWithPullRequest(t, { 'infra/main.tf': 'resource {}\n', 'docs/big.md': lines });
  const result = await runPullRequestGates(setup(new FakeExec()), { storyKey: 'AB-1', round: 1, checkout: repo, baseDir: repo, baseRef: 'HEAD~1', repository: 'github:o/r' });
  const report = at(result.reports, 0);
  assert.equal(report.status, 'FAILED');
  assert.deepEqual(report.findings.map((entry) => [entry.severity, entry.ruleId, entry.location?.path]), [['HIGH', 'GATE5-PROTECTED-PATH', 'infra/main.tf']]);
  assert.deepEqual(result.planned.map((entry) => entry.id), ['review-code-spec', 'review-code-standards']);
});
