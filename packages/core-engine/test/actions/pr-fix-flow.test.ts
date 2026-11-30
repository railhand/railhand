import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { buildStartRequest, runGit } from '@railhand/core-testkit';
import type { UnitInput } from '../../src/runs/types.ts';
import { makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { PR_URL, REPO, openPullRequest } from './review-fixture.ts';

const KEY = 'TASK-0001';
const BRANCH = 'feature/abc-12';
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function setup(t: TestContext): Promise<Harness> {
  const h = await makeHarness(t, { codeHost: true });
  assert.ok(h.codeHost);
  await openPullRequest(t, h.codeHost);
  const at = '2026-10-28T10:00:00Z';
  h.codeHost.addThread(REPO, 1, { id: 'human-1', isResolved: false, isOutdated: false, authorType: 'User', comments: [{ id: 'hc', author: 'jdoe', authorType: 'User', body: 'Rename this value', createdAt: at }] });
  h.codeHost.addThread(REPO, 1, { id: 'bot-1', isResolved: false, isOutdated: false, authorType: 'Bot', comments: [{ id: 'bc', author: 'copilot', authorType: 'Bot', body: 'Add a test', createdAt: at }] });
  h.codeHost.addThread(REPO, 1, { id: 'old-1', isResolved: true, isOutdated: false, authorType: 'User', comments: [{ id: 'oc', author: 'jdoe', authorType: 'User', body: 'Done already', createdAt: at }] });
  return h;
}

function edit(input: UnitInput): unknown {
  mkdirSync(join(input.checkout ?? '', 'src'), { recursive: true });
  writeFileSync(join(input.checkout ?? '', 'src', `fix-${String(input.round)}.kt`), `class Fix${String(input.round)}\n`);
  return { action: 'fix', reply: 'Fixed.' };
}

async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 40): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    await h.tick(KEY);
  }
  throw new Error(`The story did not reach the goal. State: ${(await h.record(KEY)).state}`);
}

test('TC-346 a pr-fix story adopts the pull request as its only part, with no analysis, no spec and no plan', async (t) => {
  const h = await setup(t);
  await h.start(buildStartRequest({ kind: 'pr-fix', pullRequestUrl: PR_URL }));
  const record = await until(h, (entry) => entry.state === 'IMPLEMENTING');
  assert.equal(record.repository, 'github:yourcompany/sample');
  assert.equal(record.kind, 'pr-fix');
  assert.equal(record.parts.length, 1);
  const [part] = record.parts;
  assert.deepEqual([part?.number, part?.state, part?.branch, part?.pr?.number, part?.subTaskKey], [1, 'PR_REVIEW', BRANCH, 1, `${KEY}-01`]);
  assert.deepEqual(h.tracker.subTaskKeys(KEY), [`${KEY}-01`]);
  assert.deepEqual(h.units.calls.of('run'), []);
  assert.equal(h.knowledge.calls.of('prepare').length, 1);
});

test('TC-346 a pr-fix story whose pull request is merged is blocked and changes nothing', async (t) => {
  const h = await setup(t);
  assert.ok(h.codeHost);
  h.codeHost.setPullRequest(REPO, 1, { state: 'closed', merged: true });
  await h.start(buildStartRequest({ kind: 'pr-fix', pullRequestUrl: PR_URL }));
  await h.tick(KEY);
  await h.tick(KEY);
  assert.equal((await h.record(KEY)).parts.length, 0);
  assert.match(h.failures.failures.at(-1)?.message ?? '', /is merged/);
});

test('TC-346 a pull request from a fork, from the base branch or against another base is refused, and one from the same repository is adopted', async (t) => {
  const cases: [Record<string, string>, RegExp | undefined][] = [
    [{ headRepo: 'someone/sample' }, /fork/],
    [{ headRepo: '' }, /fork/],
    [{ headBranch: 'main' }, /base branch/],
    [{ baseBranch: 'release' }, /default branch/],
    [{ headRepo: 'YourCompany/Sample' }, undefined],
  ];
  for (const [change, refused] of cases) {
    const h = await setup(t);
    const host = h.codeHost;
    assert.ok(host);
    const read = host.readPullRequest.bind(host);
    host.readPullRequest = async (repo, number) => ({ ...(await read(repo, number)), ...change });
    await h.start(buildStartRequest({ kind: 'pr-fix', pullRequestUrl: PR_URL }));
    await h.tick(KEY);
    await h.tick(KEY);
    assert.equal((await h.record(KEY)).parts.length, refused === undefined ? 1 : 0, JSON.stringify(change));
    if (refused !== undefined) assert.match(h.failures.failures.at(-1)?.message ?? '', refused);
  }
});

test('TC-348 every open thread is answered on the branch of the pull request, only the bot thread is resolved, and the pull request itself is not changed', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  const before = await host.readPullRequest(REPO, 1);
  h.units.queue('handle-pr-comment', edit, edit);
  await h.start(buildStartRequest({ kind: 'pr-fix', pullRequestUrl: PR_URL }));
  const done = await until(h, (entry) => entry.state === 'HUMAN_REVIEW');
  assert.deepEqual(done.parts[0]?.handledThreadIds, ['human-1', 'bot-1']);
  const threads = await host.listReviewThreads(REPO, 1);
  assert.deepEqual(threads.map((thread) => [thread.id, thread.isResolved]), [['human-1', false], ['bot-1', true], ['old-1', true]]);
  assert.match(threads[0]?.comments.at(-1)?.body ?? '', /Fixed\.\n\nFixed in .*\/commits\/[0-9a-f]{40}/);
  const after = await host.readPullRequest(REPO, 1);
  assert.deepEqual([after.title, after.body, after.draft], [before.title, before.body, before.draft]);
  assert.equal(host.pullRequests(REPO).length, 1);
  assert.deepEqual(host.reviewerRequests(REPO, 1), []);
  assert.equal(host.botReviewRequests(REPO, 1), 0);
  const log = (await runGit(['log', '-2', '--format=%s', BRANCH], { cwd: host.bareRepoPath(REPO) })).trim().split('\n');
  assert.deepEqual(log.map((line) => line.slice(0, 4)), ['fix:', 'fix:']);
  assert.deepEqual(h.gates.codeRequests.map((request) => request.stage), ['fix', 'pre-pr', 'fix', 'pre-pr']);
  assert.equal(await exists(h.paths.checkoutDir(`${KEY}-01`)), false);
  assert.equal(h.notifier.ofKind('pr-ready').length, 1);
  assert.deepEqual(h.failures.failures, []);
  host.setPullRequest(REPO, 1, { state: 'closed', merged: true });
  assert.equal((await until(h, (entry) => entry.state === 'DONE')).state, 'DONE');
});

test('TC-347 a thread that ends with the reply of the orchestrator is not handled again by a new pr-fix story', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  h.units.queue('handle-pr-comment', edit, edit);
  await h.start(buildStartRequest({ kind: 'pr-fix', pullRequestUrl: PR_URL }));
  await until(h, (entry) => entry.state === 'HUMAN_REVIEW');
  await h.start(buildStartRequest({ ref: 'inbox/second.md', key: 'TASK-0002', kind: 'pr-fix', pullRequestUrl: PR_URL }));
  for (let index = 0; index < 8; index += 1) await h.tick('TASK-0002');
  assert.equal((await h.record('TASK-0002')).state, 'HUMAN_REVIEW');
  assert.equal(h.units.calls.of('run').length, 2);
});

test('TC-349 the code gates of a pr-fix part get every path as touches, because the story has no plan', async (t) => {
  const h = await setup(t);
  h.units.queue('handle-pr-comment', edit, edit);
  await h.start(buildStartRequest({ kind: 'pr-fix', pullRequestUrl: PR_URL }));
  await until(h, (entry) => entry.state === 'HUMAN_REVIEW');
  assert.ok(h.gates.codeRequests.length > 0);
  for (const request of h.gates.codeRequests) assert.deepEqual(request.plan.touches, ['**'], request.stage);
});
