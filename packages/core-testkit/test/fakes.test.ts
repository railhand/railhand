import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isOrchError } from '@railhand/core-api';
import {
  buildIncident,
  buildNotification,
  buildQuestionRound,
  buildSpecFiles,
  buildStartRequest,
  buildStoryRecord,
  buildSubTaskInput,
  fixedClock,
  FakeAdvisor,
  FakeAuthProvider,
  FakeCodeHost,
  FakeControlApi,
  FakeDocsStore,
  FakeIssueTracker,
  FakeNotifier,
  FakeStateStore,
  FakeWebUi,
  runGit,
  tempDir,
} from '../src/index.ts';

const REPO = { hostId: 'fake-github', owner: 'yourcompany', name: 'sample' };

test('TC-901 FakeIssueTracker lets a test play the person', async () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  assert.deepEqual(await tracker.findStarts(), []);
  tracker.addStart(buildStartRequest({ ref: 'a.md', key: 'JIRA-5', kind: 'bug' }));
  const key = await tracker.acceptStart((await tracker.findStarts())[0] ?? buildStartRequest());
  assert.equal(key, 'JIRA-5');
  assert.equal((await tracker.readIssue(key)).type, 'Bug');
  assert.deepEqual(await tracker.findStarts(), []);
  const since = clock.now().toISOString();
  clock.advance(1000);
  assert.deepEqual(await tracker.listChanged(since), []);
  tracker.addComment(key, 'An answer', { id: 'u1', name: 'Jane' });
  assert.deepEqual(await tracker.listChanged(since), [key]);
  assert.equal((await tracker.readIssue(key)).comments[0]?.author?.name, 'Jane');
  tracker.addComment(key, 'No author');
  tracker.pushSignal(key, { kind: 'approved' });
  assert.equal((await tracker.readSignals(key, { status: 'x' })).length, 1);
  tracker.clearSignals(key);
  assert.equal((await tracker.readSignals(key, { status: 'x' })).length, 0);
  tracker.setAnswers(key, { round: 1, answers: [{ questionId: 'Q-1', text: 'USD' }] });
  assert.equal((await tracker.readAnswers(key, 1))?.answers[0]?.text, 'USD');
  tracker.addUser({ id: 'u1', name: 'Jane', email: 'Jane@yourcompany.example' });
  tracker.addUser({ id: 'u2', name: 'No email' });
  assert.equal((await tracker.findUserByEmail('jane@yourcompany.example'))?.id, 'u1');
  await tracker.postQuestions(key, buildQuestionRound(1));
  assert.equal(tracker.questionRounds(key).length, 1);
  const a = await tracker.upsertSubTask(key, buildSubTaskInput(1));
  const b = await tracker.upsertSubTask(key, buildSubTaskInput(2));
  assert.deepEqual(tracker.subTaskKeys(key), [a.key, b.key]);
  tracker.addForeignLink(b.key, { url: 'https://yourcompany.atlassian.net/browse/X-1', relation: 'Relates' });
  await tracker.setBlockedBy(b.key, [a.key]);
  assert.deepEqual(tracker.blockedBy(b.key), [a.key]);
  assert.deepEqual((await tracker.readIssue(b.key)).links.map((link) => link.relation), ['Relates', 'Blocks']);
  const status = await tracker.setStatus(a.key, 'DONE');
  assert.equal(status.status, 'DONE');
  assert.equal((await tracker.readIssue(a.key)).isFinal, true);
  await tracker.closeSubTask(b.key);
  await tracker.attach(key, [{ name: 'a.bin', content: new Uint8Array([1, 2]), mimeType: 'application/octet-stream' }, { name: 'b.txt', content: 'text' }]);
  assert.equal(tracker.storedFiles(key).length, 2);
  assert.deepEqual([...(await (await tracker.readIssue(key)).attachments[0]?.read() ?? [])], [1, 2]);
  await tracker.clearRequest(key);
  await assert.rejects(tracker.clearRequest('NOPE-1'), (error: unknown) => isOrchError(error) && error.httpStatus === 404);
  assert.ok(tracker.calls.of('upsertSubTask').length === 2);
  assert.throws(() => tracker.blockedBy('NOPE-1'));
});

test('TC-901 FakeStateStore refuses an invalid record and counts records', async () => {
  const store = new FakeStateStore();
  await assert.rejects(store.save({ ...buildStoryRecord(), priority: 9 }), (error: unknown) => isOrchError(error) && error.kind === 'permanent');
  assert.equal(store.size, 0);
  await store.save(buildStoryRecord());
  assert.equal(store.size, 1);
  assert.deepEqual(store.calls.methods, ['save', 'save']);
});

test('TC-901 FakeDocsStore keeps the spec and the review that a test sets', async () => {
  const docs = new FakeDocsStore();
  const links = await docs.publishSpec('TASK-0001', buildSpecFiles());
  assert.equal(links.root, 'fake-docs://TASK-0001/index.md');
  assert.equal(links.parts[0]?.link, 'fake-docs://TASK-0001/01-add-endpoint.md');
  assert.equal(links.clarifications, 'fake-docs://TASK-0001/decisions.md');
  assert.equal((await docs.publishSpec('TASK-0002', { index: 'x', parts: [] })).clarifications, undefined);
  assert.equal(docs.published('TASK-0001')?.parts.length, 2);
  docs.setReview('TASK-0001', 'changes-requested', [{ id: 'c1', text: 'Fix this' }]);
  assert.equal((await docs.readReview('TASK-0001')).comments.length, 1);
  docs.setReview('TASK-0001', 'approved');
  assert.equal((await docs.readReview('TASK-0001')).decision, 'approved');
  await docs.startNewReview('TASK-0001');
  assert.equal((await docs.readReview('TASK-0001')).decision, 'pending');
});

test('TC-901 FakeNotifier records and can fail, and FakeAdvisor answers from a queue', async () => {
  const notifier = new FakeNotifier('mine');
  assert.equal(notifier.id, 'mine');
  await notifier.notify(buildNotification({ kind: 'blocked' }));
  await notifier.notify(buildNotification({ kind: 'questions' }));
  assert.equal(notifier.ofKind('blocked').length, 1);
  notifier.failWith = new Error('down');
  await assert.rejects(notifier.notify(buildNotification()), /down/);
  assert.equal(notifier.notifications.length, 2);

  const advisor = new FakeAdvisor();
  const signal = new AbortController().signal;
  advisor.queue({ action: 'replan', reason: 'r', report: 'p' });
  assert.equal((await advisor.advise(buildIncident(), signal)).action, 'replan');
  assert.equal((await advisor.advise(buildIncident(), signal)).action, 'retry');
  assert.equal((await advisor.advise(buildIncident({ allowedActions: [] }), signal)).action, 'block');
  assert.equal(advisor.incidents.length, 3);
  await assert.rejects(advisor.advise(buildIncident(), AbortSignal.abort(new Error('stop'))), /stop/);
});

test('TC-901 the web fakes record their calls', async () => {
  const control = new FakeControlApi();
  const auth = new FakeAuthProvider();
  const user = auth.user;
  assert.deepEqual(await control.listStories({}), []);
  assert.deepEqual(await control.queue(), []);
  assert.deepEqual(await control.listFailures({}), []);
  assert.equal(await control.getFailure('x'), undefined);
  assert.equal((await control.status()).killSwitch, false);
  assert.match((await control.addIssue('TASK-1', user)).message, /TASK-1/);
  await control.act('TASK-1', 'cancel', user);
  await control.setKillSwitch(true, user);
  assert.equal((await control.status()).killSwitch, true);
  assert.equal((await control.currentTrackerUser(user))?.id, 'local');
  assert.equal(control.calls.methods.length, 10);
  const ui = new FakeWebUi();
  assert.equal((await ui.start(control, auth)).url, 'http://127.0.0.1:8787');
  assert.equal(ui.running, true);
  assert.equal(ui.control, control);
  await ui.stop();
  assert.equal(ui.running, false);
});

test('TC-901 FakeCodeHost has a bare repository that takes a pushed branch and gives the PR facts', async () => {
  const dir = await tempDir();
  const host = await FakeCodeHost.create({ dir, repos: [REPO], botReview: false, baseUrl: 'https://github.yourcompany.example/' });
  const info = await host.repoInfo(REPO);
  assert.equal(info.cloneUrl, host.bareRepoPath(REPO));
  assert.deepEqual(await host.branches(REPO), ['main']);

  const work = join(dir, 'work');
  await runGit(['clone', info.cloneUrl, work]);
  await runGit(['checkout', '-b', 'ai/part-1'], { cwd: work });
  await mkdir(join(work, 'src'));
  await writeFile(join(work, 'src', 'a.txt'), 'a\n');
  await runGit(['add', '.'], { cwd: work });
  await runGit(['commit', '-m', 'Part 1'], { cwd: work });
  await runGit(['push', 'origin', 'ai/part-1'], { cwd: work });
  const tip = await host.branchTip(REPO, 'ai/part-1');
  assert.ok(tip);
  assert.equal(await host.branchTip(REPO, 'no-such-branch'), undefined);

  const pr = await host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'ai/part-1', base: 'main' });
  assert.equal(pr.headSha, tip);
  assert.equal(pr.url, 'https://github.yourcompany.example/yourcompany/sample/pull/1');
  await assert.rejects(host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'ai/part-1', base: 'main' }), (e: unknown) => isOrchError(e) && e.httpStatus === 422);
  assert.equal(await host.requestBotReview(REPO, 1), 'disabled');
  assert.equal(host.botReviewRequests(REPO, 1), 0);

  host.setPullRequest(REPO, 1, { merged: true, state: 'closed', mergeable: false, behind: true, mergeableState: 'dirty', draft: false, headSha: 'f'.repeat(40) });
  host.setPullRequestContent(REPO, 1, { files: [{ path: 'a', status: 'added', additions: 1, deletions: 0 }], commits: [{ sha: 'c1', message: 'm' }] });
  const details = await host.readPullRequest(REPO, 1);
  assert.equal(details.merged, true);
  assert.equal(details.headSha, tip, 'the head SHA comes from the bare repository when the branch exists');
  assert.equal(details.files.length, 1);
  assert.equal(host.pullRequests(REPO)[0]?.mergeableState, 'dirty');
  assert.equal((await host.findPullRequest(REPO, 'ai/part-1'))?.state, 'closed');
  assert.equal(await host.findPullRequest(REPO, 'other'), undefined);
});

test('TC-901 FakeCodeHost threads, checks, reviews and search work from helpers', async () => {
  const host = await FakeCodeHost.create({ dir: await tempDir(), clock: fixedClock('2026-10-28T10:00:00Z') });
  const repo = { hostId: 'fake-github', owner: 'yourcompany', name: 'sample' };
  const pr = await host.openDraftPullRequest(repo, { title: 'T', body: 'B', head: 'no-push', base: 'main' });
  assert.equal(pr.headSha.length, 40);
  const thread = host.addThread(repo, 1, { isResolved: false, isOutdated: false, authorType: 'Bot', comments: [] });
  const named = host.addThread(repo, 1, { id: 'own-id', isResolved: false, isOutdated: false, authorType: 'User', comments: [] });
  assert.equal(thread.id, 'thread-1');
  assert.equal(named.id, 'own-id');
  await host.replyToThread(repo, 1, thread.id, 'Fixed');
  await host.resolveThread(repo, thread.id);
  const threads = await host.listReviewThreads(repo, 1);
  const first = threads[0];
  assert.ok(first);
  assert.equal(first.isResolved, true);
  const reply = first.comments[0];
  assert.ok(reply);
  assert.equal(reply.body, 'Fixed');
  assert.equal(reply.createdAt, '2026-10-28T10:00:00.000Z');
  await assert.rejects(host.replyToThread(repo, 1, 'missing', 'x'), (e: unknown) => isOrchError(e) && e.httpStatus === 404);
  await assert.rejects(host.resolveThread({ ...repo, name: 'unknown' }, 'x'), (e: unknown) => isOrchError(e));

  host.setChecks(pr.headSha, [{ id: 'k1', name: 'build', status: 'completed', conclusion: 'failure', source: 'check-run' }]);
  host.setCheckLog('k1', 'one\ntwo\nthree');
  const [check] = await host.listChecks(repo, pr.headSha);
  assert.ok(check);
  assert.equal(await host.readCheckLog(repo, check, 2), 'two\nthree');
  assert.equal(await host.readCheckLog(repo, { ...check, id: 'none' }, 2), '');
  assert.deepEqual(await host.listChecks(repo, 'other'), []);

  host.addBotReview(repo, 1, { id: 'r1', author: 'bot', submittedAt: '2026-10-28T09:00:00Z', state: 'COMMENTED', body: 'old' });
  host.addBotReview(repo, 1, { id: 'r2', author: 'bot', submittedAt: '2026-10-28T11:00:00Z', state: 'COMMENTED', body: 'new' });
  assert.equal((await host.latestBotReview(repo, 1, '2026-10-28T08:00:00Z'))?.id, 'r2');
  assert.equal(await host.latestBotReview(repo, 1, '2026-10-28T12:00:00Z'), undefined);
  assert.equal(await host.requestBotReview(repo, 1), 'requested');
  assert.equal(host.botReviewRequests(repo, 1), 1);
  await host.requestReviewers(repo, 1, ['jdoe'], ['team-a']);
  assert.deepEqual(host.reviewerRequests(repo, 1), [{ users: ['jdoe'], teams: ['team-a'] }]);
  const review = await host.createReview(repo, 1, { body: 'Body', comments: [{ path: 'a', line: 1, body: 'c' }] });
  assert.match(review.url, /#review-1$/);
  assert.equal(host.createdReviews(repo, 1)[0]?.comments.length, 1);
  const listed = await host.listReviews(repo, 1);
  assert.deepEqual(listed.map((item) => [item.id, item.body]), [['r1', 'old'], ['r2', 'new'], ['review-1', 'Body']]);
  assert.equal(listed[2]?.state, 'COMMENTED');
  await assert.rejects(host.listReviews(repo, 999), (e: unknown) => isOrchError(e) && e.httpStatus === 404);
  await host.updatePullRequest(repo, 1, { body: 'New body', base: 'develop', head: 'other-head' });
  const updated = await host.readPullRequest(repo, 1);
  assert.deepEqual([updated.body, updated.baseBranch, updated.headBranch], ['New body', 'develop', 'other-head']);
  host.setSearchHits([{ repo, path: 'a.ts' }]);
  assert.equal((await host.searchCode('x')).length, 1);
  assert.deepEqual(await host.gitAuthEnv(repo), { GIT_TERMINAL_PROMPT: '0' });
  assert.equal(host.parsePullRequestUrl('https://other.example/a/b/pull/1'), undefined);
  assert.equal(host.parsePullRequestUrl('https://github.yourcompany.example/a/b/issues/1'), undefined);
  assert.equal(host.parsePullRequestUrl('https://github.yourcompany.example/a/b/pull/7/')?.number, 7);
  assert.equal(host.parsePullRequestUrl('https://github.yourcompany.example/a/b/pull/7/')?.repo.hostId, 'fake-github');
  assert.deepEqual(host.parseRepositoryUrl('https://github.yourcompany.example/a/b'), { hostId: 'fake-github', owner: 'a', name: 'b' });
  assert.equal(host.parseRepositoryUrl('https://github.yourcompany.example/a/b.git')?.name, 'b');
  assert.equal(host.parseRepositoryUrl('https://github.yourcompany.example/a/b/')?.name, 'b');
  assert.equal(host.parseRepositoryUrl('https://github.yourcompany.example/a/b/pull/7'), undefined);
  assert.equal(host.parseRepositoryUrl('https://other.example/a/b'), undefined);
  assert.equal(host.parseRepositoryUrl('b'), undefined);
  await assert.rejects(host.repoInfo({ ...repo, name: 'unknown' }), (e: unknown) => isOrchError(e) && e.httpStatus === 404);
});

test('TC-901 FakeCodeHost gives two pull requests that are opened at the same time two numbers', async () => {
  const host = await FakeCodeHost.create({ dir: await tempDir(), repos: [REPO] });
  const open = (head: string) => host.openDraftPullRequest(REPO, { title: head, body: '', head, base: 'main' });
  const [first, second] = await Promise.all([open('ai/part-1'), open('ai/part-2')]);
  // Which call gets which number is not fixed, but each number must belong to its own branch.
  assert.deepEqual([first.number, second.number].sort(), [1, 2]);
  for (const pr of [first, second]) assert.equal((await host.readPullRequest(REPO, pr.number)).headBranch, pr.headBranch);
  const same = await Promise.allSettled([open('ai/part-3'), open('ai/part-3')]);
  assert.deepEqual(same.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
});

test('TC-901 FakeCodeHost compares review times as times and gives no log lines for a limit of 0, as the GitHub adapter does', async () => {
  const host = await FakeCodeHost.create({ dir: await tempDir(), repos: [REPO] });
  await host.openDraftPullRequest(REPO, { title: 'T', body: 'B', head: 'ai/part-1', base: 'main' });
  const review = (id: string, submittedAt: string) => ({ id, author: 'bot', submittedAt, state: 'COMMENTED', body: '' });
  // As texts, `12:00:00Z` sorts after `12:00:00.500Z`, but it is the earlier time.
  host.addBotReview(REPO, 1, review('whole', '2026-10-28T12:00:00Z'));
  assert.equal(await host.latestBotReview(REPO, 1, '2026-10-28T12:00:00.500Z'), undefined);
  host.addBotReview(REPO, 1, review('half', '2026-10-28T12:00:00.500Z'));
  assert.equal((await host.latestBotReview(REPO, 1, '2026-10-28T11:00:00Z'))?.id, 'half');

  host.setCheckLog('k', 'a\nb\n');
  const check = { id: 'k', name: 'build', status: 'completed', source: 'check-run' } as const;
  assert.equal(await host.readCheckLog(REPO, check, 0), '');
});

test('TC-901 FakeIssueTracker keeps a story that is accepted again and cancels a closed sub-task, as the real trackers do', async () => {
  const tracker = new FakeIssueTracker({ starts: [] });
  const request = buildStartRequest({ key: 'JIRA-7' });
  await tracker.acceptStart(request);
  tracker.addComment('JIRA-7', 'An answer');
  // The engine accepts a start again when the process stopped before the first save.
  assert.equal(await tracker.acceptStart(request), 'JIRA-7');
  assert.equal((await tracker.readIssue('JIRA-7')).comments.length, 1);
  const sub = await tracker.upsertSubTask('JIRA-7', buildSubTaskInput(1));
  await tracker.closeSubTask(sub.key);
  const closed = await tracker.readIssue(sub.key);
  assert.deepEqual([closed.status, closed.isFinal], ['CANCELLED', true]);
});
