import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runGit, tempDir } from '@railhand/core-testkit';
import { readReports } from '../../src/actions/code-gates.ts';
import { readOutcomes } from '../../src/actions/outcomes.ts';
import { composePrBody } from '../../src/actions/pr-body.ts';
import type { GateReport } from '../../src/engine/services.ts';
import { budgetMarker } from '../../src/lead/health.ts';
import { decide } from '../../src/workflow/decide.ts';
import { buildObs, buildSpec } from '../builders.ts';
import type { Harness } from './harness.ts';
import type { StoryOptions } from './part-setup.ts';
import { BRANCH, KEY, partOf, pushToDefault, REPO, setupStory, writeInCheckout } from './part-setup.ts';

const SUB = `${KEY}-01`;
const UNIT = `${KEY}-01:implement-part:1`;
const TEXT = { title: 'Add the endpoint', body: 'This adds the health endpoint.' };

function passed(gate: GateReport['gate']): GateReport {
  return { gate, status: 'PASSED', command: `cmd ${String(gate)}`, durationMs: 3, excerpt: '', reason: 'ok', findings: [] };
}

/** A part in AI_REVIEW with a checkout, one change, a commit and a push. */
async function pushed(t: Parameters<typeof setupStory>[0], file = 'src/Endpoint.kt', content = 'class Endpoint\n', options: StoryOptions = {}): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })], options);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, SUB, file, content);
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: UNIT };
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'push-1' }]);
  return h;
}

async function gitOut(h: Harness, ...args: string[]): Promise<string> {
  return runGit(args, { cwd: h.paths.checkoutDir(SUB) });
}

test('TC-324 the work is committed with the unit trailer, once, and pushed to the remote', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  assert.equal((await gitOut(h, 'branch', '--show-current')).trim(), BRANCH);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: UNIT };
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: false, commit, idempotencyKey: 'c1' }]);
  assert.deepEqual(await h.codeHost?.branches(REPO), ['main']);
  const message = await gitOut(h, 'log', '-1', '--format=%B');
  assert.match(message, /^feat: Add endpoint \(TASK-0001-01\)/);
  assert.match(message, /Railhand-Unit: TASK-0001-01:implement-part:1/);
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'c2' }]);
  assert.equal((await gitOut(h, 'rev-list', '--count', 'HEAD')).trim(), '2');
  assert.deepEqual((await h.codeHost?.branches(REPO))?.sort(), [BRANCH, 'main']);
  const delivery = JSON.parse(await readFile(join(h.paths.subTaskDir(KEY, SUB), 'delivery.json'), 'utf8')) as { headSha: string; pushedAt: string };
  assert.equal(delivery.headSha, (await gitOut(h, 'rev-parse', 'HEAD')).trim());
  assert.equal(delivery.pushedAt, h.clock.now().toISOString());
});

test('TC-324 a repeat of the push with the same commit, as after a kill, keeps the time of the push (NFR-04)', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: UNIT };
  const read = async (): Promise<{ headSha: string; pushedAt: string }> => JSON.parse(await readFile(join(h.paths.subTaskDir(KEY, SUB), 'delivery.json'), 'utf8')) as { headSha: string; pushedAt: string };
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'c1' }]);
  const first = await read();
  h.clock.advance(60_000);
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'c1' }]);
  assert.deepEqual(await read(), first);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint2\n');
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit: { ...commit, unitId: 'TASK-0001-01:fix-gate:1' }, idempotencyKey: 'c2' }]);
  assert.equal((await read()).pushedAt, h.clock.now().toISOString(), 'a new commit moves the time');
});

test('TC-324 an open pull request of the branch is updated and no second one is opened', async (t) => {
  const h = await pushed(t);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await host.openDraftPullRequest(REPO, { title: 'Old', body: 'old', head: BRANCH, base: 'main' });
  const open = { kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' };
  await h.executor.execute([open]);
  assert.equal(host.calls.of('openDraftPullRequest').length, 1);
  assert.equal(host.calls.of('updatePullRequest').length, 1);
  assert.equal(host.pullRequests(REPO).at(0)?.title, TEXT.title);
  assert.deepEqual((await h.record(KEY)).parts.at(0)?.pr, { number: 1, url: 'https://github.yourcompany.example/yourcompany/sample/pull/1' });
});

test('TC-325 a new pull request is a draft with links, the gate report and no tool name', async (t) => {
  const trackerUrls: Record<string, string> = {};
  const h = await pushed(t, undefined, undefined, { trackerUrls });
  h.gates.queue([passed(2), passed(3), { ...passed(6), findings: [{ id: 'F1', severity: 'LOW', ruleId: 'STYLE-1', quote: 'x', text: 'Name is long', fix: 'Shorten' }] }]);
  await h.executor.execute([
    { kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 1 },
    { kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: ['copilot (src/a.kt): Please check'], warnings: ['Bot review skipped: botReviewer is none.'], idempotencyKey: 'pr-1' },
  ]);
  const pr = h.codeHost?.pullRequests(REPO)[0];
  assert.equal(pr?.draft, true);
  const { body } = pr;
  assert.match(body, /This adds the health endpoint\./);
  assert.match(body, /Sub-task: TASK-0001-01/);
  assert.match(body, /Story: TASK-0001/);
  assert.match(body, /\| 3 Build and tests \| PASSED \| `cmd 3`/);
  assert.match(body, /\[LOW\] STYLE-1/);
  assert.match(body, /Bot review skipped/);
  assert.match(body, /copilot \(src\/a\.kt\): Please check/);
  assert.doesNotMatch(body, /claude|railhand|generated by|anthropic/i);
  const request = h.gates.codeRequests[0];
  assert.equal(request?.baseRef, 'origin/main');
  assert.equal(request.checkout, h.paths.checkoutDir(SUB));
  assert.equal(request.autonomy, 'full');
  const outcomes = await readOutcomes(h.paths.storyDir(KEY));
  assert.deepEqual(outcomes.map((outcome) => [outcome.promptId, outcome.partNumber]), [['gates-fix', 1]]);
  const storyUrl = 'https://github.yourcompany.example/yourcompany/sample/issues/1';
  trackerUrls[KEY] = storyUrl;
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-325-2' }]);
  const updated = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.ok(updated.split('\n').includes(`- Story: ${storyUrl}`));
  assert.ok(!updated.includes(h.workDir));
});

test('TC-421 the gate request says when the plan has no tasks, and gives the touches when it has', async (t) => {
  const h = await pushed(t);
  h.gates.queue([passed(2), passed(3)]);
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 1 }]);
  assert.equal(h.gates.codeRequests[0]?.plan.noPlan, true);
  const tasks = [{ id: 'T1', title: 'Add it', requirementIds: ['REQ-001'], testCaseIds: ['TC-001'], touches: ['src/Endpoint.kt'], dependsOn: [] }];
  await writeFile(join(h.paths.subTaskDir(KEY, SUB), 'tasks.json'), JSON.stringify(tasks));
  h.gates.queue([passed(2), passed(3)]);
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 2 }]);
  const second = h.gates.codeRequests[1];
  assert.deepEqual(second?.plan.touches, ['src/Endpoint.kt']);
  assert.notEqual(second.plan.noPlan, true);
});

test('TC-327 the profile with autonomy unverified gives the label not-verified and a review area gives ai-needs-human', async (t) => {
  const h = await pushed(t);
  h.profiles.settingsValue = { autonomy: 'unverified', humanReviewAreas: ['src/**'] };
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  assert.deepEqual(h.codeHost?.pullRequests(REPO).at(0)?.labels.sort(), ['ai-needs-human', 'not-verified']);
});

test('TC-343 the profile with autonomy build-only gives the label not-verified and the line not run (build-only)', async (t) => {
  const h = await pushed(t);
  h.profiles.settingsValue = { autonomy: 'build-only', humanReviewAreas: [] };
  h.gates.queue([passed(3)]);
  await h.executor.execute([
    { kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'pre-pr', round: 1 },
    { kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' },
  ]);
  assert.equal(h.gates.codeRequests.at(0)?.autonomy, 'build-only');
  const pr = h.codeHost?.pullRequests(REPO)[0];
  assert.deepEqual(pr?.labels, ['not-verified']);
  assert.match(pr.body, /tests: not run \(build-only\)/);
});

test('TC-328 a reply with the commit link resolves a thread of a bot only and saves the thread ID once', async (t) => {
  const h = await pushed(t);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  const comment = (author: string, type: 'Bot' | 'User') => ({ id: `${author}-c`, author, authorType: type, body: 'Look here', createdAt: '2026-10-28T09:00:00Z' });
  host.addThread(REPO, 1, { id: 'bot-1', isResolved: false, isOutdated: false, authorType: 'Bot', comments: [comment('copilot', 'Bot')] });
  host.addThread(REPO, 1, { id: 'human-1', isResolved: false, isOutdated: false, authorType: 'User', comments: [comment('jdoe', 'User')] });
  const reply = (threadId: string) => ({ kind: 'reply-thread' as const, storyKey: KEY, part: 1, threadId, reply: 'Fixed.', withCommitLink: true, resolve: true, idempotencyKey: `r-${threadId}` });
  await h.executor.execute([reply('bot-1'), reply('human-1'), reply('bot-1')]);
  const threads = await host.listReviewThreads(REPO, 1);
  assert.equal(threads.find((thread) => thread.id === 'bot-1')?.isResolved, true);
  assert.equal(threads.find((thread) => thread.id === 'human-1')?.isResolved, false);
  const sha = (await gitOut(h, 'rev-parse', 'HEAD')).trim();
  const replies = threads.find((thread) => thread.id === 'bot-1')?.comments.filter((entry) => entry.author === 'orchestrator') ?? [];
  assert.equal(replies.length, 1);
  assert.match(replies.at(0)?.body ?? '', new RegExp(`pull/1/commits/${sha}`));
  assert.deepEqual((await h.record(KEY)).parts.at(0)?.handledThreadIds, ['bot-1', 'human-1']);
});

test('TC-328 a reply that was posted but not saved before a kill is not posted a second time', async (t) => {
  const h = await pushed(t);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  const first = { id: 'human-c', author: 'jdoe', authorType: 'User' as const, body: 'Look here', createdAt: '2026-10-28T09:00:00Z' };
  host.addThread(REPO, 1, { id: 'human-1', isResolved: false, isOutdated: false, authorType: 'User', comments: [first] });
  const reply = { kind: 'reply-thread' as const, storyKey: KEY, part: 1, threadId: 'human-1', reply: 'Fixed.', withCommitLink: false, resolve: false, idempotencyKey: 'r-human-1' };
  await h.executor.execute([reply]);
  const saved = await h.record(KEY);
  const part = saved.parts.at(0);
  assert.ok(part !== undefined);
  part.handledThreadIds = [];
  await h.state.save(saved);
  await h.executor.execute([reply]);
  const thread = (await host.listReviewThreads(REPO, 1)).find((entry) => entry.id === 'human-1');
  assert.equal(thread?.comments.filter((entry) => entry.author === 'orchestrator').length, 1);
  assert.deepEqual((await h.record(KEY)).parts.at(0)?.handledThreadIds, ['human-1']);
});

test('TC-333 a conflict is found, resolved, the rebase continues and the push uses force-with-lease', async (t) => {
  const h = await pushed(t, 'README.md', 'mine\n');
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  await pushToDefault(h, 'README.md', 'theirs\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 1 }]);
  const first = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.equal(first?.step, 'rebase');
  assert.deepEqual(first.conflicts, ['README.md']);
  assert.match(first.ref ?? '', /other change/);
  await writeInCheckout(h, SUB, 'README.md', 'merged\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'continue', round: 2 }]);
  const second = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.equal(second?.step === 'rebase' && second.clean, true);
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: UNIT };
  const body = 'The branch was rebased.\n\n- README.md';
  await h.executor.execute([
    { kind: 'commit-push', storyKey: KEY, part: 1, push: true, force: true, commit, idempotencyKey: 'push-2' },
    { kind: 'post-pr-comment', storyKey: KEY, part: 1, body, idempotencyKey: 'comment-1' },
    { kind: 'post-pr-comment', storyKey: KEY, part: 1, body, idempotencyKey: 'comment-1' },
  ]);
  assert.equal(await host.branchTip(REPO, BRANCH), (await gitOut(h, 'rev-parse', 'HEAD')).trim());
  assert.equal(await readFile(join(h.paths.checkoutDir(SUB), 'README.md'), 'utf8'), 'merged\n');
  assert.deepEqual(host.createdReviews(REPO, 1).map((review) => review.body), [`${body}\n\n<!-- comment-1 -->`]);
});

test('TC-333 a rebase continue that runs again after the rebase has ended, as after a kill, is clean and fails nothing', async (t) => {
  const h = await pushed(t, 'README.md', 'mine\n');
  await pushToDefault(h, 'README.md', 'theirs\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 1 }]);
  await writeInCheckout(h, SUB, 'README.md', 'merged\n');
  const again = { kind: 'rebase' as const, storyKey: KEY, part: 1, step: 'continue' as const, round: 2 };
  await h.executor.execute([again]);
  const head = await gitOut(h, 'rev-parse', 'HEAD');
  const report = await h.executor.execute([again]);
  assert.deepEqual(report.failedStories, []);
  assert.equal(await gitOut(h, 'rev-parse', 'HEAD'), head);
  const last = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.equal(last?.step === 'rebase' && last.clean, true);
});

test('TC-333 a rebase continue without a rebase and without the new default branch still fails', async (t) => {
  const h = await pushed(t, 'README.md', 'mine\n');
  await pushToDefault(h, 'README.md', 'theirs\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 1 }]);
  await gitOut(h, 'rebase', '--abort');
  const report = await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'continue', round: 2 }]);
  assert.deepEqual(report.failedStories, [KEY]);
});

test('TC-333 a comment that was posted but not saved before a kill is not posted a second time', async (t) => {
  const h = await pushed(t);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  const comment = { kind: 'post-pr-comment' as const, storyKey: KEY, part: 1, body: 'The branch was rebased.', idempotencyKey: 'railhand:TASK-0001:rebase-comment-01-1' };
  await h.executor.execute([comment]);
  const saved = await h.record(KEY);
  saved.handled.commentIds = saved.handled.commentIds.filter((id) => id !== comment.idempotencyKey);
  await h.state.save(saved);
  await h.executor.execute([comment]);
  assert.equal(host.createdReviews(REPO, 1).length, 1);
  assert.ok((await h.record(KEY)).handled.commentIds.includes(comment.idempotencyKey));
});

test('TC-335 cancel stops the parts first, keeps the branch and the PR, comments once and sets CANCELLED', async (t) => {
  const h = await pushed(t);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  const record = await h.record(KEY);
  const pr = await host.readPullRequest(REPO, 1);
  const actions = decide(record, buildObs({ signals: [{ kind: 'cancel' }], parts: { 1: { number: 1, pr } } }), h.cfg, h.clock.now());
  await h.executor.execute(actions);
  assert.deepEqual(h.stopped, [`${KEY}:1`, `${KEY}:story`]);
  assert.deepEqual((await host.branches(REPO)).sort(), [BRANCH, 'main']);
  assert.equal(host.pullRequests(REPO).at(0)?.state, 'open');
  assert.deepEqual(host.createdReviews(REPO, 1).map((review) => review.body), [`Stopped by cancel.\n\n<!-- railhand:${KEY}:cancel-comment-01 -->`]);
  const after = await h.record(KEY);
  assert.equal(after.state, 'CANCELLED');
  assert.equal(after.parts.at(0)?.state, 'CANCELLED');
  const rerun = await h.executor.execute(actions);
  assert.equal(rerun.failedStories.length, 0);
  assert.equal(host.createdReviews(REPO, 1).length, 1);
});

test('TC-335 resume of a blocked part resets the counter and the tracker sees the state before', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'BLOCKED', stateBefore: 'FIXING', counters: { gateRounds: 3, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 } })]);
  const record = await h.record(KEY);
  await h.executor.execute(decide(record, buildObs({ signals: [{ kind: 'resume' }] }), h.cfg, h.clock.now()));
  const part = (await h.record(KEY)).parts[0];
  assert.equal(part?.state, 'FIXING');
  assert.equal(part.counters.gateRounds, 0);
  assert.equal((await h.tracker.readIssue(SUB)).status, 'FIXING');
});

test('TC-336 the Developer run of a bug story gets the skill bug-fix-test-first, a feature story does not', async (t) => {
  const result = { summary: 'done', changedFiles: [], notes: [] };
  for (const kind of ['bug', 'feature'] as const) {
    const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)]);
    const record = await h.record(KEY);
    record.kind = kind;
    await h.state.save(record);
    await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
    h.units.queue('implement-part', result);
    await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'implement-part', round: 1, partNumber: 1, partCounter: 'gateRounds', ref: 'x' }]);
    const input = h.units.inputs.at(-1);
    assert.deepEqual(input?.extraSkills, kind === 'bug' ? ['bug-fix-test-first'] : undefined);
    assert.equal(input?.baseDir, h.paths.subTaskDir(KEY, SUB));
    assert.equal(input.partNumber, 1);
    assert.match(input.variables.specPart ?? '', /Part 1/);
    const outcome = (await readOutcomes(h.paths.storyDir(KEY)))[0];
    assert.equal(outcome?.partNumber, 1);
    assert.equal(outcome.ref, 'x');
    assert.equal((await h.record(KEY)).parts.at(0)?.counters.gateRounds, 1);
  }
});

test('TC-430 the pull request body has the tokens of the story from the run log, and none when the run log has no number', async (t) => {
  const h = await pushed(t);
  const open = (key: string) => ({ kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: key });
  await h.executor.execute([open('pr-1')]);
  assert.doesNotMatch(h.codeHost?.pullRequests(REPO)[0]?.body ?? '', /tokens/);
  const log = h.paths.runLog(KEY);
  const ended = (fields: Record<string, unknown>): string => JSON.stringify({ time: '2026-10-28T09:00:00.000Z', kind: 'agent-run-end', storyKey: KEY, status: 'completed', ...fields });
  await writeFile(log, [await readFile(log, 'utf8').catch(() => ''), ended({ inputTokens: 1000, outputTokens: 40 }), ended({ inputTokens: 200, outputTokens: 10, cacheReadTokens: 50 }), ''].join('\n'));
  await h.executor.execute([open('pr-2')]);
  const body = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.match(body, /Agent tokens of the story: 1,200 input, 50 output, 50 cache read\./);
});

test('TC-431 the pull request body has the agent run counts from the run log, and none when the run log has no runs', async (t) => {
  const h = await pushed(t);
  const open = (key: string) => ({ kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: key });
  await h.executor.execute([open('pr-runs-1')]);
  assert.doesNotMatch(h.codeHost?.pullRequests(REPO)[0]?.body ?? '', /Agent runs of the story/);
  const log = h.paths.runLog(KEY);
  const ended = (fields: Record<string, unknown>): string => JSON.stringify({ time: '2026-10-28T09:00:00.000Z', kind: 'agent-run-end', storyKey: KEY, status: 'completed', resultValid: true, ...fields });
  await writeFile(
    log,
    [
      await readFile(log, 'utf8').catch(() => ''),
      ended({ unit: `${KEY}:analyze-repository:1`, resultValid: false }),
      ended({ unit: `${KEY}:repair-result:1`, resultValid: true }),
      ended({ unit: `${KEY}-01:implement-part:1`, status: 'crashed', resultValid: false }),
      '',
    ].join('\n'),
  );
  await h.executor.execute([open('pr-runs-2')]);
  const body = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.match(body, /Agent runs of the story: 3 runs, 1 repair, 2 failed\./);
});

test('TC-354 update-delivery appends deduplicated needsHumanThreads and clears them with null', async (t) => {
  const h = await pushed(t);
  await h.executor.execute([{ kind: 'update-delivery', storyKey: KEY, part: 1, patch: { needsHumanThreads: ['thread t-1: refused'] } }]);
  await h.executor.execute([{ kind: 'update-delivery', storyKey: KEY, part: 1, patch: { needsHumanThreads: ['thread t-1: refused', 'thread t-2: needs choice'] } }]);
  const subDir = h.paths.subTaskDir(KEY, `${KEY}-01`);
  const afterAdd = JSON.parse(await readFile(`${subDir}/delivery.json`, 'utf8')) as { needsHumanThreads?: string[] };
  assert.deepEqual(afterAdd.needsHumanThreads, ['thread t-1: refused', 'thread t-2: needs choice']);
  await h.executor.execute([{ kind: 'update-delivery', storyKey: KEY, part: 1, patch: { needsHumanThreads: null } }]);
  const afterClear = JSON.parse(await readFile(`${subDir}/delivery.json`, 'utf8')) as { needsHumanThreads?: string[] };
  assert.equal(afterClear.needsHumanThreads, undefined);
});

test('TC-362 the pull request body prints safe labels for local tracker and spec paths and keeps saved local paths', async (t) => {
  const subPath = 'C:\\Users\\yourcompany\\railhand\\stories\\TASK-0001\\subtasks\\TASK-0001-01.md';
  const storyPath = 'C:\\Users\\yourcompany\\railhand\\stories\\TASK-0001\\story.md';
  const rootPath = 'C:\\Users\\yourcompany\\railhand\\stories\\TASK-0001\\spec\\index.md';
  const partPath = 'C:\\Users\\yourcompany\\railhand\\stories\\TASK-0001\\spec\\01-add-endpoint.md';
  const h = await pushed(t, undefined, undefined, { trackerUrls: { [SUB]: subPath, [KEY]: storyPath } });
  await writeFile(join(h.paths.storyDir(KEY), 'spec', 'links.json'), JSON.stringify({ root: rootPath, parts: [{ number: 1, link: partPath }] }));
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-119' }]);
  const body = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.match(body, /## Links/);
  for (const line of ['- Sub-task: TASK-0001-01', '- Story: TASK-0001', '- Spec part: TASK-0001, part 1']) assert.ok(body.split('\n').includes(line), line);
  assert.doesNotMatch(body, /yourcompany|Users|railhand/);
  for (const path of [subPath, storyPath, rootPath, partPath]) assert.ok(!body.includes(path), path);
  assert.equal((await h.tracker.readIssue(SUB)).url, subPath);
  const saved = JSON.parse(await readFile(join(h.paths.storyDir(KEY), 'spec', 'links.json'), 'utf8')) as { parts: { number: number; link: string }[] };
  assert.equal(saved.parts.find((part) => part.number === 1)?.link, partPath);
});

test('TC-362 the blocking part line prints a safe fallback for a local path and keeps an https URL', async (t) => {
  const h = await pushed(t);
  const record = await h.record(KEY);
  const part1 = record.parts.find((part) => part.number === 1);
  if (part1 === undefined) throw new Error('part 1 is missing');
  part1.dependsOn = [2];
  record.parts.push(partOf(2, { state: 'DONE', pr: { number: 2, url: 'C:\\Users\\yourcompany\\pr.md' } }));
  await h.state.save(record);
  const open = (key: string) => ({ kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: key });
  await h.executor.execute([open('pr-block-1')]);
  const first = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.ok(first.split('\n').includes('- Blocking part 02: TASK-0001, part 2'));
  assert.doesNotMatch(first, /yourcompany|Users|pr\.md/);
  const realUrl = 'https://github.yourcompany.example/yourcompany/sample/pull/2';
  const saved = await h.record(KEY);
  const blocker = saved.parts.find((part) => part.number === 2);
  if (blocker?.pr === undefined) throw new Error('the blocking part has no PR');
  blocker.pr.url = realUrl;
  await h.state.save(saved);
  await h.executor.execute([open('pr-block-2')]);
  const second = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.ok(second.split('\n').includes(`- Blocking part 02: ${realUrl}`));
});

test('TC-362 the spec part line keeps an https link unchanged', async (t) => {
  const h = await pushed(t);
  const url = 'https://github.yourcompany.example/yourcompany/sample/blob/main/spec/01-add-endpoint.md';
  await writeFile(join(h.paths.storyDir(KEY), 'spec', 'links.json'), JSON.stringify({ root: url, parts: [{ number: 1, link: url }] }));
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-spec-1' }]);
  const body = h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  assert.ok(body.split('\n').includes(`- Spec part: ${url}`));
});

/** A part in AI_REVIEW without a checkout, because `open-or-update-pr` needs none. */
function reviewed(t: Parameters<typeof setupStory>[0], options: StoryOptions = {}): Promise<Harness> {
  return setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })], options);
}

/** An `open-or-update-pr` of part 1. It has safe text where the test gives no other text. */
function openPr(idempotencyKey: string, patch: { title?: string; body?: string; warnings?: string[]; openComments?: string[] } = {}) {
  const text = { title: patch.title ?? TEXT.title, body: patch.body ?? TEXT.body };
  return { kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text, openComments: patch.openComments ?? [], warnings: patch.warnings ?? [], idempotencyKey };
}

async function successWrites(h: Harness, idempotencyKey?: string): Promise<Record<string, unknown>[]> {
  const writes = (await h.log(KEY)).filter((event) => event.kind === 'external-write' && event.action === 'open-or-update-pr' && event.result === 'ok');
  return idempotencyKey === undefined ? writes : writes.filter((event) => event.idempotencyKey === idempotencyKey);
}

/** Runs the action and checks that the barrier stopped it with this finding and without a call of the code host. */
async function assertStopped(h: Harness, action: ReturnType<typeof openPr>, section: string, line: number, type: string): Promise<string> {
  const before = h.codeHost?.calls.calls.length;
  const report = await h.executor.execute([action]);
  assert.deepEqual(report.failedStories, [KEY]);
  const failure = h.failures.failures.at(-1);
  assert.deepEqual([failure?.kind, failure?.system], ['permanent', 'code-host']);
  assert.equal(failure?.message, `The pull request text has a local path in section "${section}" at line ${String(line)} (type: ${type}).`);
  assert.equal(h.codeHost?.calls.calls.length, before, 'no call of the code host');
  assert.deepEqual(await successWrites(h, action.idempotencyKey), []);
  return failure.message;
}

/** No pull request exists, the part has none, and the run log has no successful write. */
async function assertNoPullRequest(h: Harness): Promise<void> {
  for (const method of ['openDraftPullRequest', 'updatePullRequest', 'repoInfo']) assert.deepEqual(h.codeHost?.calls.of(method), [], method);
  assert.deepEqual(h.codeHost?.pullRequests(REPO), []);
  assert.equal((await h.record(KEY)).parts.at(0)?.pr, undefined);
  assert.deepEqual(await successWrites(h), []);
}

/** The 1-based line of a text in the body that the executor composes, for a story whose issues have no web address. */
async function bodyLineOf(h: Harness, text: string, extra: { warnings?: string[]; openComments?: string[] } = {}): Promise<number> {
  const links = [{ label: 'Sub-task', url: SUB, fallback: SUB }, { label: 'Story', url: KEY, fallback: KEY }];
  const reports = await readReports(h.paths.subTaskDir(KEY, SUB));
  const body = composePrBody({ autonomy: 'full', reports, warnings: extra.warnings ?? [], openComments: extra.openComments ?? [], description: TEXT.body, links });
  const index = body.split('\n').findIndex((line) => line.includes(text));
  assert.ok(index >= 0, text);
  return index + 1;
}

/** Saves the gate reports of the part and forgets the calls of the code host that the gate run made. */
async function runGatesWith(h: Harness, reports: GateReport[]): Promise<void> {
  h.gates.queue(reports);
  await h.executor.execute([{ kind: 'run-code-gates', storyKey: KEY, part: 1, stage: 'fix', round: 1 }]);
  assert.ok(h.codeHost !== undefined);
  h.codeHost.calls.calls.length = 0;
}

test('TC-362 a local path in the description stops the pull request before the code host, and a safe retry opens it', async (t) => {
  const h = await reviewed(t);
  const message = await assertStopped(h, openPr('pr-body', { body: 'The build log is in C:\\Users\\yourcompany\\work\\build.log' }), 'body', 1, 'drive path');
  assert.doesNotMatch(message, /yourcompany|Users|build\.log/);
  await assertNoPullRequest(h);
  await h.executor.execute([openPr('pr-body')]);
  assert.equal(h.codeHost?.pullRequests(REPO).length, 1);
  assert.equal(h.codeHost.pullRequests(REPO)[0]?.draft, true);
  assert.equal((await h.record(KEY)).parts.at(0)?.pr?.number, 1);
});

test('TC-362 a local path in the title stops a new pull request, and a safe retry opens it', async (t) => {
  const h = await reviewed(t);
  const message = await assertStopped(h, openPr('pr-title', { title: 'Fix C:\\Users\\yourcompany\\a.md' }), 'title', 1, 'drive path');
  assert.doesNotMatch(message, /yourcompany|Users|a\.md/);
  await assertNoPullRequest(h);
  await h.executor.execute([openPr('pr-title')]);
  assert.equal(h.codeHost?.pullRequests(REPO)[0]?.title, TEXT.title);
});

test('TC-362 a local path in a new title stops the update of a pull request, and a safe title updates it', async (t) => {
  const h = await reviewed(t);
  await h.executor.execute([openPr('pr-1')]);
  const old = h.codeHost?.pullRequests(REPO)[0];
  const oldPr = (await h.record(KEY)).parts.at(0)?.pr;
  assert.ok(old !== undefined && oldPr !== undefined);
  const message = await assertStopped(h, openPr('pr-2', { title: 'Fix C:\\Users\\yourcompany\\b.md' }), 'title', 1, 'drive path');
  assert.doesNotMatch(message, /yourcompany|Users|b\.md/);
  assert.deepEqual(h.codeHost?.calls.of('updatePullRequest'), []);
  assert.deepEqual(h.codeHost.pullRequests(REPO)[0], old);
  assert.deepEqual((await h.record(KEY)).parts.at(0)?.pr, oldPr);
  await h.executor.execute([openPr('pr-3', { title: 'Add the health endpoint' })]);
  assert.equal(h.codeHost.calls.of('updatePullRequest').length, 1);
  assert.equal(h.codeHost.pullRequests(REPO)[0]?.title, 'Add the health endpoint');
});

test('TC-362 a local path in a new description stops the update and keeps the old body, and a safe text updates it', async (t) => {
  const h = await reviewed(t);
  await h.executor.execute([openPr('pr-1')]);
  const old = h.codeHost?.pullRequests(REPO)[0]?.body;
  await assertStopped(h, openPr('pr-2', { body: 'Read /home/yourcompany/notes.md' }), 'body', 1, 'user path');
  assert.deepEqual(h.codeHost?.calls.of('updatePullRequest'), []);
  assert.equal(h.codeHost.pullRequests(REPO)[0]?.body, old);
  await h.executor.execute([openPr('pr-3', { body: 'The endpoint now has a test.' })]);
  assert.equal(h.codeHost.calls.of('updatePullRequest').length, 1);
  assert.match(h.codeHost.pullRequests(REPO)[0]?.body ?? '', /^The endpoint now has a test\./);
});

test('TC-362 a local path in a Gate 6 finding stops the pull request', async (t) => {
  const h = await reviewed(t);
  const finding = { id: 'F1', severity: 'LOW' as const, ruleId: 'STYLE-1', quote: 'x', text: 'See /home/yourcompany/notes.md', fix: 'Remove the path' };
  await runGatesWith(h, [passed(2), passed(3), { ...passed(6), findings: [finding] }]);
  const line = await bodyLineOf(h, '/home/yourcompany/notes.md');
  const message = await assertStopped(h, openPr('pr-finding'), 'Standards findings', line, 'user path');
  assert.doesNotMatch(message, /yourcompany|Users|notes\.md|\/home\//);
  await assertNoPullRequest(h);
});

test('TC-362 a local path in a row of the gate report stops the pull request', async (t) => {
  const h = await reviewed(t);
  await runGatesWith(h, [{ ...passed(2), reason: 'C:\\Users\\yourcompany\\gate.log' }]);
  const line = await bodyLineOf(h, 'gate.log');
  const message = await assertStopped(h, openPr('pr-row'), 'Gate report', line, 'drive path');
  assert.doesNotMatch(message, /yourcompany|Users|gate\.log/);
  await assertNoPullRequest(h);
});

test('TC-362 a local path in a warning stops the pull request, and a retry without it opens one', async (t) => {
  const h = await reviewed(t);
  const warnings = ['The gate log is in C:\\Users\\yourcompany\\build.log'];
  const line = await bodyLineOf(h, 'build.log', { warnings });
  const message = await assertStopped(h, openPr('pr-warning', { warnings }), 'Warnings', line, 'drive path');
  assert.doesNotMatch(message, /yourcompany|Users|build\.log/);
  await assertNoPullRequest(h);
  await h.executor.execute([openPr('pr-warning')]);
  assert.equal(h.codeHost?.pullRequests(REPO).length, 1);
  assert.doesNotMatch(h.codeHost.pullRequests(REPO)[0]?.body ?? '', /yourcompany|build\.log/);
  assert.equal((await h.record(KEY)).parts.at(0)?.pr?.number, 1);
});

test('TC-362 a rejected update saves neither its text nor its warnings for the next update', async (t) => {
  const h = await reviewed(t);
  await h.executor.execute([openPr('pr-1', { warnings: ['The first warning.'] })]);
  const rejected = openPr('pr-2', { title: 'Fix /home/yourcompany/a.md', body: 'Rejected text.', warnings: ['The rejected warning.'] });
  await assertStopped(h, rejected, 'title', 1, 'user path');
  // The update after a fix round has no text, so it reads the saved one.
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, openComments: [], warnings: [], idempotencyKey: 'pr-3' }]);
  assert.equal(h.codeHost?.calls.of('updatePullRequest').length, 1);
  const pr = h.codeHost.pullRequests(REPO)[0];
  assert.equal(pr?.title, TEXT.title);
  assert.ok(pr.body.startsWith(TEXT.body));
  assert.ok(pr.body.split('\n').includes('- The first warning.'));
  assert.doesNotMatch(pr.body, /Rejected text|The rejected warning/);
});

test('TC-362 a local path in an open comment of the bot stops the pull request', async (t) => {
  const h = await reviewed(t);
  const openComments = ['copilot (src/a.kt): see /home/yourcompany/notes.md'];
  const line = await bodyLineOf(h, 'notes.md', { openComments });
  const message = await assertStopped(h, openPr('pr-comment', { openComments }), 'Open comments of the bot', line, 'user path');
  assert.doesNotMatch(message, /yourcompany|notes\.md|\/home\//);
  await assertNoPullRequest(h);
});

/** Each root of the run stops the action: with `/`, with backslashes and as a `file://` URL. */
async function assertRootsStopped(h: Harness, roots: readonly string[]): Promise<void> {
  for (const [index, root] of roots.entries()) {
    const slashed = root.replaceAll('\\', '/');
    const backslashed = root.replaceAll('/', '\\');
    const cases = [[`${slashed}/story.md`, 'run root'], [`${backslashed}\\story.md`, 'run root'], [pathToFileURL(join(root, 'story.md')).href, 'file URL']] as const;
    for (const [spelling, [path, type]] of cases.entries()) {
      const message = await assertStopped(h, openPr(`pr-root-${String(index)}-${String(spelling)}`, { body: `See ${path}` }), 'body', 1, type);
      for (const text of [root, slashed, backslashed, path]) assert.ok(!message.includes(text), 'no root text in the message');
    }
  }
  await assertNoPullRequest(h);
}

test('TC-362 the work folder, the story folder, the checkouts and the home folder stop the pull request', async (t) => {
  const h = await reviewed(t);
  await assertRootsStopped(h, [h.paths.workDir, h.paths.storyDir(KEY), h.paths.checkoutsDir, h.paths.checkoutDir(SUB), homedir()]);
});

test('TC-362 the home folder of this computer alone stops the pull request', async (t) => {
  const h = await reviewed(t);
  await assertStopped(h, openPr('pr-home', { body: `See ${homedir()}` }), 'body', 1, 'run root');
  await assertNoPullRequest(h);
});

test('TC-362 a checkout root outside the work folder and its checkout folder stop the pull request', async (t) => {
  const checkoutsDir = await tempDir(t);
  const h = await reviewed(t, { checkoutsDir });
  await assertRootsStopped(h, [checkoutsDir, join(checkoutsDir, SUB)]);
});

const SAFE_LINES = [
  'https://github.yourcompany.example/yourcompany/sample/pull/1',
  'https://github.yourcompany.example/home/yourcompany/page.md',
  'HTTPS://github.yourcompany.example/home/yourcompany/page.md',
  '[page](https://github.yourcompany.example/home/yourcompany/page.md)',
  '`https://github.yourcompany.example/home/yourcompany/page.md`',
  'diff --git a/src/main/App.java b/src/main/App.java',
  '+++ b/src/main/App.java',
  'src/main/App.java',
  'a/src/A.kt',
  'npm run lint',
  '/v1/models',
  '/opt/app/story.md',
];

test('TC-362 web URLs, relative paths, commands and example paths open the pull request unchanged', async (t) => {
  const h = await reviewed(t);
  await h.executor.execute([openPr('pr-safe', { body: [TEXT.body, '', ...SAFE_LINES].join('\n') })]);
  assert.deepEqual(h.failures.failures, []);
  const body = h.codeHost?.pullRequests(REPO)[0]?.body.split('\n') ?? [];
  for (const line of SAFE_LINES) assert.ok(body.includes(line), line);
});

test('a trailer of the same unit ID in the default branch does not stop the commit', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  // An earlier story with the same key, for example of another work folder, is merged already.
  const other = join(h.workDir, 'earlier');
  await runGit(['clone', host.bareRepoPath(REPO), other]);
  await runGit(['commit', '--allow-empty', '-m', `feat: earlier work\n\nRailhand-Unit: ${UNIT}`], { cwd: other });
  await runGit(['push', 'origin', 'main'], { cwd: other });
  await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: UNIT };
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'push-1' }]);
  assert.equal((await gitOut(h, 'rev-list', '--count', 'origin/main..HEAD')).trim(), '1');
  assert.equal((await gitOut(h, 'status', '--porcelain')).trim(), '');
});

test('TC-333 a continue with markers in a conflicted file returns the file and commits nothing', async (t) => {
  const h = await pushed(t, 'README.md', 'mine\n');
  await pushToDefault(h, 'README.md', 'theirs\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 1 }]);
  const head = await gitOut(h, 'rev-parse', 'HEAD');
  // The agent reported success but left the markers. A second continue after a kill finds a new conflict in the same way.
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'continue', round: 2 }]);
  const outcome = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.equal(outcome?.step, 'rebase');
  assert.deepEqual([outcome.clean, outcome.conflicts], [false, ['README.md']]);
  assert.equal(await gitOut(h, 'rev-parse', 'HEAD'), head);
  assert.match(await gitOut(h, 'status', '--porcelain'), /^UU README\.md|^AA README\.md/);
});

test('a rebase that a blocked part left open, with unresolved files, starts again after a resume', async (t) => {
  const h = await pushed(t, 'README.md', 'mine\n');
  await pushToDefault(h, 'README.md', 'theirs\n');
  await h.executor.execute([{ kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 1 }]);
  // The actions of `resume` for a part in REBASING: the checkout of the pushed branch, then a new start.
  const report = await h.executor.execute([{ kind: 'create-checkout', storyKey: KEY, part: 1, from: 'branch' }, { kind: 'rebase', storyKey: KEY, part: 1, step: 'start', round: 2 }]);
  assert.deepEqual(report.failedStories, []);
  const outcome = (await readOutcomes(h.paths.storyDir(KEY))).at(-1);
  assert.equal(outcome?.step, 'rebase');
  assert.deepEqual(outcome.conflicts, ['README.md']);
});

test('TC-441 the pull request body warns that the story cost limit is not verified, when the agent reports no cost', async (t) => {
  const h = await pushed(t);
  const open = (key: string) => ({ kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: key });
  const body = (): string => h.codeHost?.pullRequests(REPO)[0]?.body ?? '';
  const warning = '- The agent module reports no cost, so the story cost limit is NOT_VERIFIED.';
  await h.executor.execute([open('pr-budget-1')]);
  assert.equal(body().includes(warning), false);
  // The mark that the cost check of a unit leaves on the story (AC-703.5).
  const record = await h.state.load(KEY);
  assert.ok(record !== undefined);
  record.handled.commentIds.push(budgetMarker(KEY));
  await h.state.save(record);
  await h.executor.execute([open('pr-budget-2')]);
  assert.ok(body().split('\n').includes(warning), body());
});
