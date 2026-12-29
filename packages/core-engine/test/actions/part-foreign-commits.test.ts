import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { runGit } from '@railhand/core-testkit';
import type { Action } from '../../src/workflow/actions.ts';
import type { Harness } from './harness.ts';
import { BRANCH, KEY, partOf, pushToDefault, REPO, setupStory, writeInCheckout } from './part-setup.ts';

const SUB = `${KEY}-01`;
const COMMIT = { type: 'feat' as const, title: 'Add endpoint', unitId: `${SUB}:implement-part:1` };
const FIX = { ...COMMIT, unitId: `${SUB}:fix-findings:1` };

const checkout: Action = { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'branch' };
const rebaseStart: Action = { kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 1 };

function push(force: boolean, commit = COMMIT): Action {
  return { kind: 'commit-push', storyKey: KEY, part: 1, push: true, ...(force ? { force } : {}), commit, idempotencyKey: `p:${commit.unitId}:${String(force)}` };
}

/** A part with a pushed branch and a checkout that is still there, as in `PR_REVIEW`. */
async function pushedPart(t: TestContext): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'PR_REVIEW' })]);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  await h.executor.execute([push(false)]);
  return h;
}

function bare(h: Harness): string {
  assert.ok(h.codeHost !== undefined);
  return h.codeHost.bareRepoPath(REPO);
}

/** The clone of a person who works on the branch of the pull request. */
async function personClone(h: Harness): Promise<string> {
  const dir = join(h.workDir, 'person');
  await runGit(['clone', '--branch', BRANCH, bare(h), dir]);
  return dir;
}

async function commitFile(dir: string, path: string, message: string): Promise<void> {
  await mkdir(join(dir, path, '..'), { recursive: true });
  await writeFile(join(dir, path), `${message}\n`);
  await runGit(['add', '-A'], { cwd: dir });
  await runGit(['commit', '-m', message], { cwd: dir });
}

/** A person pushes one commit to the branch of the pull request. */
async function personPushes(h: Harness, message = 'human fix'): Promise<void> {
  const dir = await personClone(h);
  await commitFile(dir, 'human.txt', message);
  await runGit(['push', 'origin', BRANCH], { cwd: dir });
}

async function remoteLog(h: Harness): Promise<string> {
  return runGit(['log', '--format=%s', BRANCH], { cwd: bare(h) });
}

function lastFailure(h: Harness): string {
  const failure = h.failures.failures.at(-1);
  assert.ok(failure !== undefined);
  assert.equal(failure.kind, 'permanent');
  return failure.message;
}

test('TC-364 a commit that a person pushed stays in the branch after a rebase with a force push', async (t) => {
  const h = await pushedPart(t);
  await personPushes(h);
  await pushToDefault(h, 'README.md', 'moved\n');
  const report = await h.executor.execute([checkout, rebaseStart, push(true)]);
  assert.deepEqual(report.failedStories, []);
  const log = await remoteLog(h);
  assert.match(log, /human fix/);
  assert.match(log, /other change/);
});

test('TC-364 the rebase takes the commits of a person also without a new create-checkout', async (t) => {
  const h = await pushedPart(t);
  await personPushes(h);
  await pushToDefault(h, 'README.md', 'moved\n');
  const report = await h.executor.execute([rebaseStart, push(true)]);
  assert.deepEqual(report.failedStories, []);
  assert.match(await remoteLog(h), /human fix/);
});

test('TC-364 the checkout is fast forwarded before agent work, and the next push keeps the commit', async (t) => {
  const h = await pushedPart(t);
  await personPushes(h);
  await h.executor.execute([checkout]);
  assert.match(await runGit(['log', '--format=%s'], { cwd: h.paths.checkoutDir(SUB) }), /human fix/);
  await writeInCheckout(h, SUB, 'src/Fix.kt', 'class Fix\n');
  const report = await h.executor.execute([push(false, FIX)]);
  assert.deepEqual(report.failedStories, []);
  assert.match(await remoteLog(h), /human fix/);
});

test('TC-364 a checkout with own commits and new commits of a person blocks the part', async (t) => {
  const h = await pushedPart(t);
  await writeInCheckout(h, SUB, 'src/Fix.kt', 'class Fix\n');
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: false, commit: FIX, idempotencyKey: 'local' }]);
  await personPushes(h);
  const report = await h.executor.execute([checkout]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.match(lastFailure(h), /has commits that the checkout .* does not have.*does not remove a commit that it did not create/s);
  assert.match(await remoteLog(h), /human fix/);
  assert.match(await runGit(['log', '--format=%s', '-1'], { cwd: h.paths.checkoutDir(SUB) }), /Add endpoint/);
});

for (const force of [false, true]) {
  test(`TC-364 a commit that a person pushed during the work stops the ${force ? 'force ' : ''}push`, async (t) => {
    const h = await pushedPart(t);
    await pushToDefault(h, 'README.md', 'moved\n');
    await h.executor.execute(force ? [checkout, rebaseStart] : [checkout]);
    await personPushes(h);
    await writeInCheckout(h, SUB, 'src/Fix.kt', 'class Fix\n');
    const report = await h.executor.execute([push(force, FIX)]);
    assert.deepEqual(report.failedStories, [KEY]);
    assert.match(lastFailure(h), /does not remove a commit that it did not create/);
    assert.match(await remoteLog(h), /human fix/);
  });
}

test('TC-364 an own rebase that is not pushed yet is not taken for a foreign change', async (t) => {
  const h = await pushedPart(t);
  await pushToDefault(h, 'README.md', 'moved\n');
  await h.executor.execute([checkout, rebaseStart]);
  const report = await h.executor.execute([checkout, rebaseStart, push(true), push(true)]);
  assert.deepEqual(report.failedStories, []);
  assert.match(await remoteLog(h), /other change/);
});

test('TC-364 a part without a pull request that never pushed does not overwrite a branch with the same name', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'CODING' })]);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  const other = join(h.workDir, 'person');
  await runGit(['clone', bare(h), other]);
  await runGit(['checkout', '-b', BRANCH], { cwd: other });
  await commitFile(other, 'human.txt', 'human fix');
  await runGit(['push', 'origin', BRANCH], { cwd: other });
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  const report = await h.executor.execute([push(true)]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.match(await remoteLog(h), /human fix/);
});

/** A person merges the default branch into the pull request branch, as the button "Update branch" does, or with an own change in the merge. */
async function personMerges(h: Harness, ownChange: boolean): Promise<void> {
  const dir = await personClone(h);
  await runGit(['merge', '--no-ff', '--no-commit', 'origin/main'], { cwd: dir });
  if (ownChange) await writeFile(join(dir, 'README.md'), 'resolved by a person\n');
  await runGit(['add', '-A'], { cwd: dir });
  await runGit(['commit', '-m', 'merge main'], { cwd: dir });
  await runGit(['push', 'origin', BRANCH], { cwd: dir });
}

test('TC-365 a rebase does not drop the changes that a person made in a merge commit', async (t) => {
  const h = await pushedPart(t);
  await pushToDefault(h, 'README.md', 'moved\n');
  await personMerges(h, true);
  const report = await h.executor.execute([checkout, rebaseStart]);
  assert.deepEqual(report.failedStories, [KEY]);
  assert.match(lastFailure(h), /merge commit .* with own changes/);
  assert.match(await remoteLog(h), /merge main/);
});

test('TC-365 a clean merge of the default branch has no own change, so the rebase runs', async (t) => {
  const h = await pushedPart(t);
  await pushToDefault(h, 'README.md', 'moved\n');
  await personMerges(h, false);
  const report = await h.executor.execute([checkout, rebaseStart, push(true)]);
  assert.deepEqual(report.failedStories, []);
});
