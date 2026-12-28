import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGit } from '@railhand/core-testkit';
import { readOutcomes, saveOutcome } from '../../src/actions/outcomes.ts';
import { buildSpec } from '../builders.ts';
import { partGates, report } from '../workflow/parts-helpers.ts';
import type { Harness } from './harness.ts';
import { BRANCH, KEY, partOf, pushToDefault, REPO, setupStory, writeInCheckout } from './part-setup.ts';

const SUB = `${KEY}-01`;
const UNIT = `${KEY}-01:implement-part:1`;
const COMMIT = { type: 'feat' as const, title: 'Add endpoint', unitId: UNIT };

/** A part in AI_REVIEW with a checkout and a local commit that is not pushed: there is no pull request yet. */
async function beforePr(t: Parameters<typeof setupStory>[0]): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: false, commit: COMMIT, idempotencyKey: 'c1' }]);
  return h;
}

async function lastRebase(h: Harness) {
  const outcome = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.equal(outcome?.step, 'rebase');
  return outcome;
}

test('the check step with real git finds no new commit and changes nothing', async (t) => {
  const h = await beforePr(t);
  const before = (await runGit(['rev-parse', 'HEAD'], { cwd: h.paths.checkoutDir(SUB) })).trim();
  const report = await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'check', round: 1 }]);
  assert.deepEqual(report.failedStories, []);
  const outcome = await lastRebase(h);
  assert.equal(outcome.check, true);
  assert.equal(outcome.moved, false);
  assert.equal((await runGit(['rev-parse', 'HEAD'], { cwd: h.paths.checkoutDir(SUB) })).trim(), before);
  assert.deepEqual(await h.codeHost?.branches(REPO), ['main'], 'the branch is not pushed');
});

test('AI_REVIEW to REBASING and back: the default branch moves before the pull request, the tick rebases, the gates run again', async (t) => {
  const h = await beforePr(t);
  await pushToDefault(h, 'README.md', 'moved\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'check', round: 1 }]);
  const checked = await lastRebase(h);
  assert.equal(checked.moved, true);
  assert.match(checked.ref ?? '', /other change/);
  // The next tick reads the saved outcome, moves the part to REBASING and starts the rebase with real git.
  const tick = await h.tick(KEY);
  assert.deepEqual(tick.report.failedStories, []);
  const record = await h.record(KEY);
  assert.equal(record.parts[0]?.state, 'REBASING');
  assert.equal(record.parts[0].stateBefore, 'AI_REVIEW');
  const started = await lastRebase(h);
  assert.equal(started.check, undefined);
  assert.equal(started.clean, true);
  const log = await runGit(['log', '--format=%s', '-3'], { cwd: h.paths.checkoutDir(SUB) });
  assert.match(log, /other change/);
  assert.match(log, /Add endpoint/);
  assert.deepEqual(await h.codeHost?.branches(REPO), ['main'], 'still no push before the pull request');
  // The next tick runs the gates of the fix stage (the clean rebase is the last outcome).
  const next = await h.tick(KEY);
  assert.ok(next.actions.some((action) => action.kind === 'run-code-gates' && action.stage === 'fix'));
  assert.equal(BRANCH.startsWith('ai/'), true);
});

test('TC-359 after Gate 6 the part checks the default branch before the push and rebases when it moved', async (t) => {
  const h = await beforePr(t);
  await pushToDefault(h, 'README.md', 'moved while the review ran\n');
  await saveOutcome(h.paths.storyDir(KEY), partGates(1, 'review', [report(6, 'PASSED')]), h.clock.now());
  const checked = await h.tick(KEY);
  assert.ok(checked.actions.some((action) => action.kind === 'rebase' && action.step === 'check'));
  assert.deepEqual(await h.codeHost?.branches(REPO), ['main'], 'the branch is not pushed before the final check');
  assert.equal((await h.record(KEY)).parts[0]?.state, 'AI_REVIEW');
  const started = await h.tick(KEY);
  assert.equal((await h.record(KEY)).parts[0]?.state, 'REBASING');
  assert.ok(started.actions.some((action) => action.kind === 'rebase' && action.step === 'start'));
  const rebased = await lastRebase(h);
  assert.equal(rebased.clean, true);
  assert.deepEqual(await h.codeHost?.branches(REPO), ['main'], 'still no push before the gates run again');
  const next = await h.tick(KEY);
  assert.ok(next.actions.some((action) => action.kind === 'run-code-gates' && action.stage === 'fix'));
});

test('TC-363 a rebase after a passed Gate 6 runs Gates 2 to 5 only and then pushes', async (t) => {
  const h = await beforePr(t);
  await pushToDefault(h, 'README.md', 'moved while the review ran\n');
  await saveOutcome(h.paths.storyDir(KEY), partGates(1, 'review', [report(6, 'PASSED')]), h.clock.now());
  await h.tick(KEY); // check: the default branch moved
  await h.tick(KEY); // REBASING: rebase start
  h.gates.queue([report(2, 'PASSED')], [report(2, 'PASSED')]);
  await h.tick(KEY); // gates fix
  await h.tick(KEY); // gates pre-pr
  await h.tick(KEY); // AI_REVIEW and the last check
  assert.equal((await h.record(KEY)).parts[0]?.state, 'AI_REVIEW');
  h.units.queue('write-pr-description', { title: 'Add endpoint', summary: 'Adds the endpoint.', changes: ['Endpoint'], howToTest: 'Run the tests.', risks: 'None.' });
  const last = await h.tick(KEY);
  assert.deepEqual(last.report.failedStories, []);
  assert.deepEqual(h.gates.codeRequests.map((request) => request.stage), ['fix', 'pre-pr'], 'Gate 6 does not run again');
  assert.deepEqual((await h.codeHost?.branches(REPO))?.sort(), [BRANCH, 'main'].sort());
  assert.ok(last.actions.some((action) => action.kind === 'run-unit' && action.promptId === 'write-pr-description'));
});

test('TC-361 a part that starts after another part was merged clones the new default branch', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [
    partOf(1, { state: 'DONE' }),
    partOf(2, { state: 'PLANNED', branch: 'ai/task-0001-02-add-endpoint' }),
  ]);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await pushToDefault(h, 'README.md', 'merged first part\n');
  const main = (await runGit(['rev-parse', 'main'], { cwd: host.bareRepoPath(REPO) })).trim();
  h.units.queue('implement-part', { summary: 'done', changedFiles: ['README.md'], notes: [] });
  await h.tick(KEY);
  const dir = h.paths.checkoutDir(`${KEY}-02`);
  assert.equal((await runGit(['rev-parse', 'HEAD'], { cwd: dir })).trim(), main);
  assert.equal((await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir })).trim(), 'ai/task-0001-02-add-endpoint');
  assert.equal((await runGit(['rev-parse', '--is-shallow-repository'], { cwd: dir })).trim(), 'false');
});
