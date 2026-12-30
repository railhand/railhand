import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { runGit, tempDir } from '@railhand/core-testkit';
import { readOutcomes } from '../../src/actions/outcomes.ts';
import { review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { PR_URL, REPO, addPullRequestGates, appFinding, openPullRequest } from './review-fixture.ts';

const KEY = 'TASK-0001';
const ANALYSIS = review({ kind: 'review', pullRequestUrl: PR_URL });

async function setup(t: TestContext, title?: string): Promise<Harness> {
  const h = await makeHarness(t, { codeHost: true });
  assert.ok(h.codeHost);
  await openPullRequest(t, h.codeHost, title);
  addPullRequestGates(h, []);
  const readIssue = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (key) => ({ ...(await readIssue(key)), text: `Please review ${PR_URL}`, type: 'Review' });
  h.units.queue('analyze-requirements', ANALYSIS);
  return h;
}

function queueReviews(h: Harness, spec: ReturnType<typeof appFinding>[] = []): void {
  h.units.queue('review-code-spec', { findings: spec, summary: 'ok' });
  h.units.queue('review-code-standards', { findings: [], summary: 'ok' });
}

async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 15): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    if ((await h.tick(KEY)).actions.length === 0) break;
  }
  return h.record(KEY);
}

const reviewed = (record: StoryRecord): boolean => record.state === 'REVIEWED';

async function trackerText(h: Harness): Promise<string> {
  return (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n');
}

test('a repeat of create-review after a crash between the write and the saves posts one review (workflow section 4.2)', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  queueReviews(h, [appFinding('1', 'HIGH', 99), appFinding('2', 'MEDIUM', 2)]);
  await h.start(featureStart());
  for (let index = 0; index < 15 && host.createdReviews(REPO, 1).length === 0; index += 1) await h.tick(KEY);
  assert.equal(host.createdReviews(REPO, 1).length, 1);
  assert.match(host.createdReviews(REPO, 1)[0]?.body ?? '', /<!-- railhand:TASK-0001:review-1 -->$/);
  // The kill came after the write and before the saves: no outcome and no list of posted fingerprints.
  const dir = join(h.paths.storyDir(KEY), 'outcomes');
  for (const name of await readdir(dir)) if (name.includes('review-posted')) await rm(join(dir, name));
  await rm(join(h.paths.storyDir(KEY), 'review', 'posted.json'), { force: true });
  // The release of the checkout comes after the saves (AC-803.10), so after a real kill the checkout is still there.
  await runGit(['clone', host.bareRepoPath(REPO), h.paths.checkoutDir(`${KEY}-pr`)]);
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  assert.equal(host.createdReviews(REPO, 1).length, 1);
});

test('TC-337 AC-320.2 a false match like UTF-8 does not use up the cap of 5 issue keys that were read', async (t) => {
  const h = await setup(t, 'UTF-8 SHA-256 ISO-8601 RFC-3339 TLS-13 Add the app');
  queueReviews(h);
  await h.start(featureStart());
  await h.tracker.acceptStart({ ref: 'ABC-12', key: 'ABC-12', title: 'Add the app', kind: 'feature', owner: 'jdoe', priority: 3 });
  await until(h, reviewed);
  const facts = JSON.parse(await readFile(join(h.paths.storyDir(KEY), 'review', 'pr.json'), 'utf8')) as { issueKeys: string[] };
  assert.deepEqual(facts.issueKeys, ['ABC-12']);
});

async function readKeys(h: Harness, known: string[]): Promise<{ issueKeys: string[]; reads: string[] }> {
  const reads: string[] = [];
  const readIssue = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = (key) => {
    reads.push(key);
    return readIssue(key);
  };
  queueReviews(h);
  await h.start(featureStart());
  for (const key of known) await h.tracker.acceptStart({ ref: key, key, title: `Issue ${key}`, kind: 'feature', owner: 'jdoe', priority: 3 });
  await until(h, reviewed);
  const facts = JSON.parse(await readFile(join(h.paths.storyDir(KEY), 'review', 'pr.json'), 'utf8')) as { issueKeys: string[] };
  return { issueKeys: facts.issueKeys, reads: reads.filter((key) => key.startsWith('HOST-')) };
}

const MANY = Array.from({ length: 40 }, (_, index) => `HOST-${String(index + 1)}`);

test('TC-337 AC-320.2 at most 5 issues are read', async (t) => {
  const h = await setup(t, MANY.join(' '));
  const found = await readKeys(h, MANY.slice(0, 8));
  assert.deepEqual(found.issueKeys, ['HOST-1', 'HOST-2', 'HOST-3', 'HOST-4', 'HOST-5']);
  assert.equal(found.reads.length, 5);
});

test('TC-337 AC-320.2 a pull request with many keys that cannot be read does not cause many reads', async (t) => {
  const h = await setup(t, MANY.join(' '));
  const found = await readKeys(h, ['HOST-1', 'HOST-40']);
  assert.deepEqual(found.issueKeys, ['HOST-1']);
  assert.ok(found.reads.length <= 20);
});

test('TC-337 a pull request that is closed and not merged stops with a message and nothing is posted on it', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  host.setPullRequest(REPO, 1, { state: 'closed', merged: false });
  await h.start(featureStart());
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  assert.equal(h.units.inputs.some((input) => input.promptId === 'review-code-spec'), false);
  assert.equal(host.createdReviews(REPO, 1).length, 0);
  assert.match(await trackerText(h), /closed, so there is nothing to review/);
});

test('TC-337 a draft pull request is reviewed like any other', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  assert.equal((await host.readPullRequest(REPO, 1)).draft, true);
  queueReviews(h, [appFinding('1', 'HIGH', 2)]);
  await h.start(featureStart());
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  assert.equal(host.createdReviews(REPO, 1).length, 1);
});

test('TC-338 a fork pull request, whose head exists only in refs/pull/1/head, is reviewed from that ref', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  await runGit(['branch', '-D', 'feature/abc-12'], { cwd: host.bareRepoPath(REPO) });
  assert.deepEqual(await host.branches(REPO), ['main']);
  queueReviews(h, [appFinding('1', 'HIGH', 2)]);
  await h.start(featureStart());
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  assert.match(h.units.inputs.find((input) => input.promptId === 'review-code-spec')?.variables.diff ?? '', /\+class App \{/);
  assert.equal(host.createdReviews(REPO, 1).length, 1);
});

async function growDiff(t: TestContext, h: Harness): Promise<void> {
  const host = h.codeHost;
  assert.ok(host);
  const work = await tempDir(t);
  const bare = host.bareRepoPath(REPO);
  await runGit(['clone', '--branch', 'feature/abc-12', bare, '.'], { cwd: work });
  await writeFile(join(work, 'big.txt'), `${'x'.repeat(99)}\n`.repeat(2100));
  await runGit(['add', '-A'], { cwd: work });
  await runGit(['commit', '-m', 'ABC-12 add a big file'], { cwd: work });
  await runGit(['push', 'origin', 'feature/abc-12'], { cwd: work });
  await runGit(['update-ref', 'refs/pull/1/head', (await runGit(['rev-parse', 'HEAD'], { cwd: work })).trim()], { cwd: bare });
}

test('TC-338 a diff over the size limit is cut, and the review and the tracker message say so also when no finding is left', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  await growDiff(t, h);
  queueReviews(h);
  await h.start(featureStart());
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  const input = h.units.inputs.find((entry) => entry.promptId === 'review-code-spec');
  assert.match(input?.variables.diff ?? '', /\(the diff is cut\)$/);
  const posted = host.createdReviews(REPO, 1);
  assert.equal(posted.length, 1);
  assert.match(posted[0]?.body ?? '', /only the first part of it was reviewed/);
  assert.match(await trackerText(h), /No problems found\. .*only the first part of it was reviewed/);
});

test('TC-338 a diff under the size limit gets no cut note', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  queueReviews(h, [appFinding('1', 'HIGH', 2)]);
  await h.start(featureStart());
  await until(h, reviewed);
  assert.doesNotMatch(host.createdReviews(REPO, 1)[0]?.body ?? '', /first part/);
  assert.doesNotMatch(await trackerText(h), /first part/);
});

test('a repeat of create-review after a kill gives the same counts and link as the run that posted it (AC-320.7)', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  queueReviews(h, [appFinding('1', 'CRITICAL', 2), appFinding('2', 'HIGH', 99)]);
  await h.start(featureStart());
  // The code host stored the review, and the answer was lost.
  const post = host.createReview.bind(host);
  const answer = { lost: true };
  host.createReview = async (repo, number, input) => {
    const created = await post(repo, number, input);
    if (!answer.lost) return created;
    answer.lost = false;
    throw new OrchError('transient', 'The request timed out', { system: 'github' });
  };
  for (let index = 0; index < 15 && answer.lost; index += 1) await h.tick(KEY);
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  assert.equal(host.createdReviews(REPO, 1).length, 1);
  const outcome = (await readOutcomes(h.paths.storyDir(KEY))).find((entry) => entry.step === 'review-posted');
  assert.ok(outcome?.step === 'review-posted');
  assert.deepEqual([outcome.counts, outcome.skippedPosted], [{ CRITICAL: 1, HIGH: 1, MEDIUM: 0, LOW: 0 }, 0]);
  const text = await trackerText(h);
  assert.match(text, /Review done: 1 CRITICAL, 1 HIGH\./);
  assert.doesNotMatch(text, /No new problems found/);
});

test('findings that did not fit into the review body are not saved as posted, so the next review can post them', async (t) => {
  const h = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  const long = 'x'.repeat(1900);
  queueReviews(h, Array.from({ length: 30 }, (_unused, index) => ({ ...appFinding(String(index), 'HIGH', 500 + index), text: long, fix: long })));
  await h.start(featureStart());
  assert.equal((await until(h, reviewed)).state, 'REVIEWED');
  const body = host.createdReviews(REPO, 1)[0]?.body ?? '';
  assert.ok(body.length <= 65_000, String(body.length));
  assert.match(body, /<!-- railhand:TASK-0001:review-1 -->$/);
  const inBody = body.match(/<!-- railhand:review:[0-9a-f]{16} -->/g)?.length ?? 0;
  assert.ok(inBody > 0 && inBody < 30, String(inBody));
  const posted = JSON.parse(await readFile(join(h.paths.storyDir(KEY), 'review', 'posted.json'), 'utf8')) as string[];
  assert.equal(posted.length, inBody);
  assert.match(await trackerText(h), new RegExp(`Review done: ${String(inBody)} HIGH\\.`));
});
