import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { PR_URL, REPO, addPullRequestGates, appFinding, openPullRequest } from './review-fixture.ts';

const KEY = 'TASK-0001';
const ANALYSIS = review({ kind: 'review', pullRequestUrl: PR_URL });

async function setup(t: Parameters<typeof makeHarness>[0]): Promise<{ h: Harness; order: string[] }> {
  const h = await makeHarness(t, { codeHost: true });
  const host = h.codeHost;
  assert.ok(host);
  await openPullRequest(t, host);
  const order: string[] = [];
  addPullRequestGates(h, order);
  const readIssue = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (key) => ({ ...(await readIssue(key)), text: `Please review ${PR_URL}`, type: 'Review' });
  const prepare = h.knowledge.prepare.bind(h.knowledge);
  h.knowledge.prepare = (repository, story) => {
    order.push('knowledge');
    return prepare(repository, story);
  };
  const run = h.units.run.bind(h.units);
  h.units.run = (input) => {
    order.push(input.promptId);
    return run(input);
  };
  return { h, order };
}

async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 15): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    const { actions } = await h.tick(KEY);
    if (actions.length === 0) break;
  }
  return h.record(KEY);
}

function queueReviews(h: Harness, spec: ReturnType<typeof appFinding>[], standards: ReturnType<typeof appFinding>[] = []): void {
  h.units.queue('review-code-spec', { findings: spec, summary: 'ok' });
  h.units.queue('review-code-standards', { findings: standards, summary: 'ok' });
}

test('TC-338 TC-339 TC-340 a review request runs knowledge, analysis, diff checks and two reviews, posts one COMMENT review and sets REVIEWED', async (t) => {
  const { h, order } = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  h.units.queue('analyze-requirements', ANALYSIS);
  queueReviews(h, [appFinding('1', 'MEDIUM', 2), appFinding('2', 'HIGH', 99), appFinding('3', 'LOW', 1)], [appFinding('4', 'CRITICAL', undefined)]);
  await h.start(featureStart());
  const record = await until(h, (entry) => entry.state === 'REVIEWED');
  assert.equal(record.state, 'REVIEWED');
  assert.equal(record.kind, 'review');
  assert.equal(record.pullRequestUrl, PR_URL);
  assert.deepEqual(order, ['knowledge', 'analyze-requirements', 'gate-5', 'review-code-spec', 'review-code-standards']);
  const reviews = host.createdReviews(REPO, 1);
  assert.equal(reviews.length, 1);
  const posted = reviews[0];
  assert.ok(posted);
  assert.equal(posted.comments.length, 1);
  assert.deepEqual([posted.comments[0]?.path, posted.comments[0]?.line], ['src/App.kt', 2]);
  assert.match(posted.comments[0]?.body ?? '', /<!-- railhand:review:[0-9a-f]{16} -->/);
  assert.match(posted.body, /1 CRITICAL, 1 HIGH, 1 MEDIUM/);
  assert.match(posted.body, /Diff checks: PASSED/);
  assert.equal(posted.commitSha, (await host.readPullRequest(REPO, 1)).headSha);
  const comments = (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n');
  assert.match(comments, /Review done: 1 CRITICAL, 1 HIGH, 1 MEDIUM\. Review: .*#review-1/);
  assert.equal(h.notifier.ofKind('story-ready').length, 1);
});

test('TC-1233 the inline comments and the body of a review hide a registered secret, and the hidden keys stay (AC-804.8)', async (t) => {
  const { h } = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  // The value has an `@`: it must be hidden before the review breaks each `@` to stop mentions.
  const secret = 'pa55@word-value';
  h.masker.register(secret);
  h.units.queue('analyze-requirements', ANALYSIS);
  const leak = (id: string, line: number | undefined) => ({ ...appFinding(id, 'HIGH', line), ruleId: `RULE-${secret}`, text: `The log has ${secret}`, fix: `Remove ${secret}` });
  queueReviews(h, [leak('1', 2), leak('2', 99)]);
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWED');
  const posted = host.createdReviews(REPO, 1)[0];
  assert.ok(posted);
  assert.equal(posted.comments.length, 1);
  for (const text of [posted.body, posted.comments[0]?.body ?? '']) {
    assert.doesNotMatch(text, /pa55/);
    assert.match(text, /The log has \*\*\*/);
    assert.match(text, /Remove \*\*\*/);
    assert.match(text, /<!-- railhand:review:[0-9a-f]{16} -->/);
  }
});

test('TC-338 the review runs get the diff, the pull request text, the check results and the checkout of the pull request', async (t) => {
  const { h } = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  const sha = (await host.readPullRequest(REPO, 1)).headSha;
  host.setChecks(sha, [{ id: '1', name: 'build', status: 'completed', conclusion: 'failure', source: 'check-run' }]);
  h.units.queue('analyze-requirements', ANALYSIS);
  queueReviews(h, []);
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWED');
  const input = h.units.inputs.find((entry) => entry.promptId === 'review-code-spec');
  assert.ok(input);
  assert.equal(input.checkout, h.paths.checkoutDir(`${KEY}-pr`));
  assert.equal(input.variables.reviewTarget, 'pull-request');
  assert.match(input.variables.diff ?? '', /\+class App \{/);
  assert.match(input.variables.specPart ?? '', /No linked issue was found/);
  assert.match(input.variables.specPart ?? '', /Adds the app/);
  assert.match(input.variables.gateResults ?? '', /CI check build: failure/);
  assert.deepEqual((input.contextFiles ?? []).map((file) => file.name), ['gate-results.md', 'pull-request.md', 'requirements.md']);
  assert.equal(host.createdReviews(REPO, 1).length, 0);
  const text = (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n');
  assert.match(text, /No problems found\./);
});

test('every agent run of a review request that uses the checkout of the pull request is marked untrusted, also a plugin review check', async (t) => {
  const { h } = await setup(t);
  const plugin = { id: 'kt-check', promptId: 'review-kotlin', origin: 'plugin' as const };
  addPullRequestGates(h, [], [{ id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' }, { id: 'review-code-standards', promptId: 'review-code-standards', origin: 'core' }, plugin]);
  h.units.queue('analyze-requirements', ANALYSIS);
  queueReviews(h, []);
  h.units.queue('review-kotlin', { findings: [], summary: 'ok' });
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWED');
  const withCheckout = h.units.inputs.filter((input) => input.checkout !== undefined);
  assert.deepEqual(withCheckout.map((input) => input.promptId), ['review-code-spec', 'review-code-standards', 'review-kotlin']);
  for (const input of withCheckout) assert.equal(input.untrustedCheckout, true, input.promptId);
  const analysis = h.units.inputs.find((input) => input.promptId === 'analyze-requirements');
  assert.ok(analysis);
  assert.equal(analysis.checkout, undefined);
  assert.equal(analysis.untrustedCheckout, undefined);
});

test('TC-337 a merged pull request stops with a message and nothing is posted on it', async (t) => {
  const { h, order } = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  host.setPullRequest(REPO, 1, { state: 'closed', merged: true });
  h.units.queue('analyze-requirements', ANALYSIS);
  await h.start(featureStart());
  const record = await until(h, (entry) => entry.state === 'REVIEWED');
  assert.equal(record.state, 'REVIEWED');
  assert.ok(!order.includes('review-code-spec'));
  assert.equal(host.createdReviews(REPO, 1).length, 0);
  assert.match((await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n'), /merged, so there is nothing to review/);
});

test('TC-337 the issue key of the pull request is read and its text goes to the reviews', async (t) => {
  const { h } = await setup(t);
  h.units.queue('analyze-requirements', ANALYSIS);
  queueReviews(h, []);
  await h.start(featureStart());
  await h.tracker.acceptStart({ ref: 'ABC-12', key: 'ABC-12', title: 'Add the app', kind: 'feature', owner: 'jdoe', priority: 3 });
  await until(h, (entry) => entry.state === 'REVIEWED');
  const input = h.units.inputs.find((entry) => entry.promptId === 'review-code-spec');
  assert.match(input?.variables.specPart ?? '', /### ABC-12: Add the app/);
  const facts = JSON.parse(await readFile(join(h.paths.storyDir(KEY), 'review', 'pr.json'), 'utf8')) as { issueKeys: string[] };
  assert.deepEqual(facts.issueKeys, ['ABC-12']);
});

test('TC-340 after resume the review runs again and posts only the new finding', async (t) => {
  const { h } = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  h.units.queue('analyze-requirements', ANALYSIS, ANALYSIS);
  queueReviews(h, [appFinding('1', 'MEDIUM', 2)]);
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWED');
  assert.equal(host.createdReviews(REPO, 1).length, 1);
  queueReviews(h, [appFinding('1', 'MEDIUM', 2), appFinding('5', 'HIGH', 3)]);
  h.tracker.pushSignal(KEY, { kind: 'resume' });
  assert.equal((await h.tick(KEY)).actions[0]?.kind, 'set-state');
  h.tracker.clearSignals(KEY);
  const again = await until(h, (entry) => entry.state === 'REVIEWED' && entry.history.filter((item) => item.to === 'REVIEWED').length === 2);
  assert.equal(again.state, 'REVIEWED');
  const reviews = host.createdReviews(REPO, 1);
  assert.equal(reviews.length, 2);
  assert.equal(reviews[1]?.comments.length, 1);
  assert.equal(reviews[1].comments[0]?.line, 3);
  const text = (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body).join('\n');
  assert.match(text, /Review done: 1 HIGH\. 1 earlier findings are already on the pull request\./);
  assert.equal(h.knowledge.calls.of('prepare').length, 1);
});

test('TC-839 the checkout of a review request is removed after the review and the next review clones again', async (t) => {
  const { h } = await setup(t);
  const host = h.codeHost;
  assert.ok(host);
  const exists = (): Promise<boolean> => stat(h.paths.checkoutDir(`${KEY}-pr`)).then(() => true, () => false);
  h.units.queue('analyze-requirements', ANALYSIS, ANALYSIS);
  queueReviews(h, [appFinding('1', 'MEDIUM', 2)]);
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWED');
  assert.equal(await exists(), false);
  queueReviews(h, [appFinding('5', 'HIGH', 3)]);
  h.tracker.pushSignal(KEY, { kind: 'resume' });
  await h.tick(KEY);
  h.tracker.clearSignals(KEY);
  await until(h, (entry) => entry.history.filter((item) => item.to === 'REVIEWED').length === 2);
  assert.equal(host.createdReviews(REPO, 1).length, 2);
  assert.equal(await exists(), false);
});

test('TC-338 a review that fails because the gate service cannot check a pull request is reported and the story waits', async (t) => {
  const { h } = await setup(t);
  Object.assign(h.gates, { runPullRequest: undefined });
  h.units.queue('analyze-requirements', ANALYSIS);
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWING');
  const { report } = await h.tick(KEY);
  const second = await h.tick(KEY);
  assert.ok(report.failedStories.length + second.report.failedStories.length > 0);
  assert.match(h.failures.failures.at(-1)?.message ?? '', /cannot check a pull request/);
  assert.equal((await h.record(KEY)).state, 'REVIEWING');
});

test('a resume of a reviewed story is used once: the request of the tracker is cleared, so no third review starts', async (t) => {
  const { h } = await setup(t);
  h.units.queue('analyze-requirements', ANALYSIS, ANALYSIS);
  queueReviews(h, [appFinding('1', 'MEDIUM', 2)]);
  await h.start(featureStart());
  await until(h, (entry) => entry.state === 'REVIEWED');
  // Like `request: resume` of a `markdown` story file: the signal stays until the tracker clears the request.
  h.tracker.clearRequest = (key) => {
    h.tracker.clearSignals(key);
    return Promise.resolve();
  };
  queueReviews(h, []);
  h.tracker.pushSignal(KEY, { kind: 'resume', at: h.clock.now().toISOString() });
  await until(h, (entry) => entry.history.filter((item) => item.to === 'REVIEWED').length === 2);
  assert.deepEqual((await h.tick(KEY)).actions, []);
  assert.equal((await h.record(KEY)).state, 'REVIEWED');
});
