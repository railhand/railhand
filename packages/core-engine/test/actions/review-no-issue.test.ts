import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { PR_URL, REPO, addPullRequestGates, appFinding, openPullRequest } from './review-fixture.ts';

const KEY = 'TASK-0001';
const ANALYSIS = review({ kind: 'review', pullRequestUrl: PR_URL });
const SAY = /No linked issue was found/;

async function setup(t: Parameters<typeof makeHarness>[0], linked: boolean): Promise<Harness> {
  const h = await makeHarness(t, { codeHost: true });
  assert.ok(h.codeHost);
  await openPullRequest(t, h.codeHost);
  addPullRequestGates(h, []);
  const readIssue = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (key) => ({ ...(await readIssue(key)), text: `Please review ${PR_URL}`, type: 'Review' });
  h.units.queue('analyze-requirements', ANALYSIS);
  h.units.queue('review-code-spec', { findings: [appFinding('1', 'HIGH', 2)], summary: 'ok' });
  h.units.queue('review-code-standards', { findings: [], summary: 'ok' });
  await h.start(featureStart());
  if (linked) await h.tracker.acceptStart({ ref: 'ABC-12', key: 'ABC-12', title: 'Add the app', kind: 'feature', owner: 'jdoe', priority: 3 });
  return h;
}

async function untilReviewed(h: Harness): Promise<StoryRecord> {
  for (let index = 0; index < 15; index += 1) {
    const record = await h.record(KEY);
    if (record.state === 'REVIEWED') return record;
    if ((await h.tick(KEY)).actions.length === 0) break;
  }
  return h.record(KEY);
}

test('TC-337 AC-320.2 an open pull request with no issue key says so in the review and in the tracker message', async (t) => {
  const h = await setup(t, false);
  assert.equal((await untilReviewed(h)).state, 'REVIEWED');
  const posted = h.codeHost?.createdReviews(REPO, 1)[0];
  assert.match(posted?.body ?? '', SAY);
  const text = (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n');
  assert.match(text, /Review done: 1 HIGH\./);
  assert.match(text, SAY);
  const notice = h.notifier.ofKind('story-ready')[0];
  assert.match(JSON.stringify(notice), SAY);
});

test('TC-337 AC-320.2 a pull request with a linked issue does not say it', async (t) => {
  const h = await setup(t, true);
  assert.ok(h.codeHost);
  assert.equal((await untilReviewed(h)).state, 'REVIEWED');
  assert.doesNotMatch(h.codeHost.createdReviews(REPO, 1)[0]?.body ?? '', SAY);
  const text = (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n');
  assert.doesNotMatch(text, SAY);
});
