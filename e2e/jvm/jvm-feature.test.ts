import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { parseDiff } from '@railhand/core-engine';
import { runGit } from '@railhand/core-testkit';
import { assertAllStepsUsed } from '../harness/agent-steps.ts';
import { E2eEnv } from '../harness/env.ts';
import { drive } from '../harness/flow.ts';
import { repoFixture } from '../harness/paths.ts';
import { pickKeys, readExpected, snapshotOf } from '../harness/snapshot.ts';
import { gateOutcome, readRunLog } from '../harness/story.ts';
import type { GateOutcome } from '../harness/story.ts';
import { assertNotStuck } from '../harness/stuck.ts';

/** The folders that a build writes. They must stay out of the fixture repository (the harness builds in a copy). */
const BUILD_OUTPUTS = ['target', 'build', '.gradle'];

/** The limit of the CRAP score in this test. The new method has the complexity 2, so its CRAP is 6 without a test and 2 with tests. */
const CRAP_LIMIT = 4;

/** Time limits. A first build downloads Maven or Gradle and the dependencies, so one call of `run-once` may take minutes. */
const CALL_TIMEOUT_MS = 900_000;
const TEST_TIMEOUT_MS = 1_800_000;

interface Expected {
  snapshot: Record<string, unknown>;
  changedFiles: string[];
  newMethod: string;
  newLines: number[];
  firstRound: { coveragePattern: string; crapPattern: string };
}

function gate3Of(results: GateOutcome[] | undefined, what: string): GateOutcome {
  const found = results?.find((entry) => entry.gate === 3);
  assert.ok(found !== undefined, `${what} has a result of Gate 3`);
  return found;
}

function presentOutputs(repo: string): string[] {
  return BUILD_OUTPUTS.filter((name) => existsSync(`${repoFixture(repo)}/${name}`));
}

/** Plays the story of the scenario folder `jvm-feature/<repo>` on the fixture repository `repo`. */
async function runStory(t: TestContext, repo: 'kotlin-maven' | 'java-gradle'): Promise<void> {
  const outputsBefore = presentOutputs(repo);
  const env = await E2eEnv.create(t, { scenario: `jvm-feature/${repo}`, repo, linkBuildCaches: true, config: { gates: { maxCrap: CRAP_LIMIT } } });
  const expected = (await readExpected(env)) as unknown as Expected;
  // The person does not merge, so the story waits for the human review of its pull request.
  const result = await drive(env, { policy: { answers: [], merge: false }, until: (record) => record?.state === 'HUMAN_REVIEW', timeoutMs: CALL_TIMEOUT_MS });
  await assertNotStuck(env, result, 'the story must reach the human review');
  const key = result.key ?? '';
  const snapshot = await snapshotOf(env, key);
  assert.deepEqual(pickKeys(snapshot, expected.snapshot), expected.snapshot);

  // Round 1 of the gates runs the fast test on the first patch. It adds a method and no test, so new code coverage is 0 %.
  const first = gate3Of(await gateOutcome(env, key, 1, 'gates-fix', 1), 'the first gate round');
  assert.equal(first.status, 'FAILED', 'Gate 3 fails when the new code is not covered');
  assert.match(first.reason, new RegExp(expected.firstRound.coveragePattern));
  // The CRAP score is computed from the complexity of the real JaCoCo report: complexity 2 and no coverage give 6, over the limit 4.
  assert.match(first.reason, new RegExp(expected.firstRound.crapPattern));
  // The fix agent runs once and adds the tests. Round 2 passes, so the CRAP score of the method is now 2, under the limit.
  const agentRuns = (await readRunLog(env, key)).filter((event) => event.kind === 'agent-run').map((event) => event.promptId);
  assert.equal(agentRuns.filter((id) => id === 'fix-gate').length, 1, 'one fix run');
  const second = gate3Of(await gateOutcome(env, key, 1, 'gates-fix', 2), 'the second gate round');
  assert.equal(second.status, 'PASSED', second.reason);
  assert.equal(second.reason, 'all checks passed', 'the coverage check and the CRAP check pass');
  assert.equal(await gateOutcome(env, key, 1, 'gates-fix', 3), undefined, 'no third round');
  // The full check before the pull request passes too, and the pull request is open.
  const full = gate3Of(await gateOutcome(env, key, 1, 'gates-pre-pr', 1), 'the pre-PR gate round');
  assert.equal(full.status, 'PASSED', full.reason);
  const pullRequest = snapshot.pullRequests[0];
  assert.ok(pullRequest !== undefined, 'the story has a pull request');
  assert.equal(pullRequest.state, 'open');

  // The pull request has the plan files only, and the new method is in the added lines of the first patch.
  const branch = pullRequest.branch;
  const changed = (await runGit(['diff', '--name-only', `main...${branch}`], { cwd: env.bare })).split('\n').filter((line) => line !== '').sort();
  assert.deepEqual(changed, expected.changedFiles);
  const main = parseDiff(await runGit(['diff', `main...${branch}`], { cwd: env.bare })).find((file) => file.path === expected.changedFiles[0]);
  const added = new Set(main?.added.map((line) => line.line));
  for (const line of expected.newLines) assert.ok(added.has(line), `line ${String(line)} of ${expected.newMethod} is an added line`);
  // The builds ran in the copy of the harness, so they left nothing in the fixture repository.
  assert.deepEqual(presentOutputs(repo), outputsBefore, 'no build output in the fixture repository');
  await assertAllStepsUsed(env);
}

test('TC-2206 kotlin-maven: Gate 3 fails for new code without a test, the fix patch makes it pass, CRAP is computed and the pull request is opened', { timeout: TEST_TIMEOUT_MS }, async (t) => {
  await runStory(t, 'kotlin-maven');
});

test('TC-2206 java-gradle: Gate 3 fails for new code without a test, the fix patch makes it pass, CRAP is computed and the pull request is opened', { timeout: TEST_TIMEOUT_MS }, async (t) => {
  await runStory(t, 'java-gradle');
});
