import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PartObservation } from '../../src/workflow/part-types.ts';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg } from '../builders.ts';
import { find, findAll, kinds, must } from './helpers.ts';
import { check, obsWith, part, partUnit, pullRequest, storyWith, thread } from './parts-helpers.ts';

const cfg = buildCfg();
const PUSHED = '2026-10-28T09:00:00.000Z';
const HEAD = 'a'.repeat(40);
const copilot = { botReviewer: 'copilot' as const, reviewers: ['alice'], reviewerTeams: ['core'] };

function counters(botRounds = 0, ciRounds = 0): { gateRounds: number; ciRounds: number; botRounds: number; rebaseRounds: number; replans: number } {
  return { gateRounds: 0, ciRounds, botRounds, rebaseRounds: 0, replans: 0 };
}

function facts(patch: Partial<PartObservation> = {}): Record<number, PartObservation> {
  return { 1: { number: 1, pr: pullRequest(), requiredChecks: ['build'], checks: [check('build')], host: copilot, delivery: { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD }, threads: [], ...patch } };
}

function at(minutes: number): Date {
  return new Date(Date.parse(PUSHED) + minutes * 60_000);
}

function record(state: 'PR_REVIEW' | 'HUMAN_REVIEW' = 'PR_REVIEW', extra = counters()) {
  return storyWith('IMPLEMENTING', [part(1, state, { pr: { number: 7, url: pullRequest().url }, counters: extra })]);
}

test('TC-326 a failed required check goes to FIXING with at most 200 log lines and a late check is reported', () => {
  const log = Array.from({ length: 400 }, (_, index) => `line ${String(index)}`).join('\n');
  const patch = { requiredChecks: ['build', 'lint'], checks: [check('build', 'failure')], checkLogs: { 'chk-build': log } };
  const actions = decide(record(), obsWith(facts(patch)), cfg, at(31));
  const fix = must(actions, 'run-unit');
  assert.equal(fix.promptId, 'fix-findings');
  assert.equal(fix.partCounter, 'ciRounds');
  assert.ok((fix.variables?.findings ?? '').split('\n').length <= 205);
  assert.equal(must(actions, 'set-part-state').to, 'FIXING');
  assert.equal(must(actions, 'post-message').issueKey, 'TASK-0001-01');
  assert.match(must(actions, 'open-or-update-pr').warnings.join(' '), /"lint" has not started/);
});

test('TC-326 a check that has not started before the wait time only waits', () => {
  const patch = { requiredChecks: ['build', 'lint'], checks: [check('build')] };
  assert.deepEqual(decide(record(), obsWith(facts(patch)), cfg, at(10)), []);
  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const late = decide(record(), obsWith(facts({ ...patch, botReview: review })), cfg, at(31));
  assert.ok(!kinds(late).includes('mark-ready'));
  assert.ok(find(late, 'post-message'));
});

test('TC-326 the report of a late check is sent once', () => {
  const patch = { requiredChecks: ['build', 'lint'], checks: [check('build')] };
  const first = decide(record(), obsWith(facts(patch)), cfg, at(31));
  const done = record();
  done.handled.commentIds.push(...(must(first, 'update-record').handle ?? []));
  assert.equal(find(decide(done, obsWith(facts(patch)), cfg, at(32)), 'post-message'), undefined);
});

test('TC-326 CI fix rounds block the part at the limit', () => {
  const patch = { checks: [check('build', 'failure')] };
  const actions = decide(record('PR_REVIEW', counters(0, 3)), obsWith(facts(patch)), cfg, at(5));
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
});

test('TC-328 an unresolved bot thread starts handle-pr-comment and a human thread is left alone', () => {
  const threads = [thread('human-1', 'User'), thread('bot-1', 'Bot')];
  const actions = decide(record(), obsWith(facts({ threads, botReview: { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' } })), cfg, at(20));
  const unit = must(actions, 'run-unit');
  assert.equal(unit.promptId, 'handle-pr-comment');
  assert.equal(unit.ref, 'bot-1');
  assert.equal(unit.partCounter, 'botRounds');
  assert.match(unit.variables?.pullRequest ?? '', /bot-1/);
  assert.equal(must(actions, 'set-part-state').stateBefore, 'PR_REVIEW');
});

test('TC-328 the answer fix saves the thread and runs the gates, the answer reply only replies', () => {
  const fixing = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url } })]);
  const fix = decide(fixing, obsWith(facts(), { outcomes: [partUnit(1, 'handle-pr-comment', { action: 'fix', reply: 'Fixed.' }, 1, 'bot-1')] }), cfg, at(20));
  assert.deepEqual(kinds(fix), ['update-delivery', 'set-part-state', 'run-code-gates']);
  assert.equal(must(fix, 'set-part-state').to, 'GATES');
  assert.deepEqual(must(fix, 'update-delivery').patch.pendingThread, { id: 'bot-1', reply: 'Fixed.' });
  const reply = decide(fixing, obsWith(facts(), { outcomes: [partUnit(1, 'handle-pr-comment', { action: 'reply', reply: 'Not needed.' }, 1, 'bot-1')] }), cfg, at(20));
  assert.equal(must(reply, 'reply-thread').resolve, false);
  assert.equal(must(reply, 'set-part-state').to, 'PR_REVIEW');
});

test('TC-354 handle-pr-comment with reply and needsHuman true saves needsHumanThreads and threadStep blocks instead of HUMAN_REVIEW', () => {
  const fixing = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url } })]);
  const refused = decide(
    fixing,
    obsWith(facts(), { outcomes: [partUnit(1, 'handle-pr-comment', { action: 'reply', reply: 'I did not make this change.\nRule forbids removing tests.', needsHuman: true }, 1, 't-1')] }),
    cfg,
    at(20),
  );
  assert.equal(must(refused, 'reply-thread').resolve, false);
  assert.deepEqual(must(refused, 'update-delivery').patch.needsHumanThreads, ['thread t-1: I did not make this change.']);
  assert.equal(must(refused, 'set-part-state').to, 'PR_REVIEW');

  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const blocked = decide(
    record(),
    obsWith(facts({ botReview: review, delivery: { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD, needsHumanThreads: ['thread t-1: I did not make this change.'] } })),
    cfg,
    at(20),
  );
  assert.equal(must(blocked, 'set-part-state').to, 'BLOCKED');
  assert.match(must(blocked, 'set-part-state').reason, /I did not make this change\./);
  assert.equal(must(blocked, 'notify').kind, 'notify');
  assert.equal(find(blocked, 'open-or-update-pr'), undefined);

  const blockedStory = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url } })]);
  const resumed = decide(
    blockedStory,
    obsWith(facts({ delivery: { pushedAt: PUSHED, headSha: HEAD, needsHumanThreads: ['thread t-1: I did not make this change.'] }, signals: [{ kind: 'resume', at: PUSHED }] })),
    cfg,
    at(25),
  );
  assert.equal(must(resumed, 'update-delivery').patch.needsHumanThreads, null);
  assert.equal(must(resumed, 'set-part-state').to, 'PR_REVIEW');
});

test('TC-378 at the bot limit a thread that needs a person blocks the part, and the reason lists the open threads', () => {
  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const delivery = { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD, needsHumanThreads: ['thread t-1: I did not make this change.'] };
  const observed = facts({ botReview: review, delivery, threads: [thread('t-2', 'Bot')] });
  const blocked = decide(record('PR_REVIEW', counters(cfg.limits.maxFixRounds)), obsWith(observed), cfg, at(20));
  assert.equal(must(blocked, 'set-part-state').to, 'BLOCKED');
  assert.match(must(blocked, 'set-part-state').reason, /I did not make this change\./);
  assert.match(must(blocked, 'set-part-state').reason, /open comments: copilot/);
  assert.equal(find(blocked, 'run-unit'), undefined);
  assert.equal(find(blocked, 'open-or-update-pr'), undefined);

  // `resume` gives the bot loop new rounds, so the open thread gets its answer after the decision of the person.
  const blockedStory = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url }, counters: counters(cfg.limits.maxFixRounds) })]);
  const resumed = decide(blockedStory, obsWith(facts({ delivery, signals: [{ kind: 'resume', at: PUSHED }] })), cfg, at(25));
  assert.equal(must(resumed, 'update-delivery').patch.needsHumanThreads, null);
  assert.deepEqual(must(resumed, 'set-part-state').patch?.counters, { botRounds: 0 });
});

test('TC-354 a pr-fix reply without needsHuman uses a neutral state reason and saves no needsHumanThreads', () => {
  const fixing = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url } })], { kind: 'pr-fix' });
  const reply = decide(fixing, obsWith(facts(), { outcomes: [partUnit(1, 'handle-pr-comment', { action: 'reply', reply: 'Explained.', needsHuman: false }, 1, 'h-1')] }), cfg, at(20));
  assert.equal(find(reply, 'update-delivery'), undefined);
  assert.equal(must(reply, 'set-part-state').reason, 'pull request comment answered');
});

test('TC-328 after the push the reply has the commit link and resolves the thread', () => {
  const fixing = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url } })]);
  const passed = { number: 1, delivery: { pendingThread: { id: 'bot-1', reply: 'Fixed.' } } } satisfies PartObservation;
  const outcomes = [partUnit(1, 'handle-pr-comment', { action: 'fix', reply: 'Fixed.' }, 1, 'bot-1'), partGates(1)];
  const actions = decide(fixing, obsWith({ 1: passed }, { outcomes }), cfg, at(20));
  assert.deepEqual(kinds(actions), ['commit-push', 'open-or-update-pr', 'reply-thread', 'set-part-state']);
  const reply = must(actions, 'reply-thread');
  assert.equal(reply.withCommitLink, true);
  assert.equal(reply.resolve, true);
  assert.equal(must(actions, 'set-part-state').to, 'PR_REVIEW');
});

function partGates(part: number) {
  return { id: `TASK-0001-0${String(part)}:gate-6:1`, seq: 500, promptId: 'gate-6', round: 1, partNumber: part, finishedAt: PUSHED, step: 'gates' as const, ok: true as const, results: [{ gate: 6 as const, status: 'PASSED' as const, command: '', durationMs: 1, excerpt: '', reason: 'ok', findings: [] }] };
}

test('TC-328 without a bot review after the push the part asks for it and waits', () => {
  const patch = { delivery: { pushedAt: PUSHED, headSha: HEAD } };
  const first = decide(record(), obsWith(facts(patch)), cfg, at(5));
  assert.deepEqual(kinds(first), ['request-bot-review']);
  assert.deepEqual(decide(record(), obsWith(facts()), cfg, at(5)), []);
});

test('TC-329 at the bot limit the part goes to human review and lists the open threads', () => {
  const threads = [thread('bot-1', 'Bot'), thread('bot-2', 'Bot')];
  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const actions = decide(record('PR_REVIEW', counters(3)), obsWith(facts({ threads, botReview: review })), cfg, at(20));
  const update = must(actions, 'open-or-update-pr');
  assert.equal(update.openComments.length, 2);
  assert.equal(must(actions, 'set-part-state').to, 'HUMAN_REVIEW');
  assert.ok(find(actions, 'post-message'));
});

test('TC-329 with botReviewer none the bot steps are skipped and the report says so', () => {
  const host = { botReviewer: 'none' as const, reviewers: [], reviewerTeams: [] };
  const actions = decide(record(), obsWith(facts({ host, delivery: { pushedAt: PUSHED, headSha: HEAD } })), cfg, at(5));
  assert.equal(find(actions, 'request-bot-review'), undefined);
  assert.match(must(actions, 'open-or-update-pr').warnings.join(' '), /Bot review skipped/);
  assert.equal(must(actions, 'set-part-state').to, 'HUMAN_REVIEW');
});

test('TC-330 passed checks and a finished bot review make the part ready for people', () => {
  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const actions = decide(record(), obsWith(facts({ botReview: review })), cfg, at(20));
  assert.deepEqual(kinds(actions), ['open-or-update-pr', 'request-reviewers', 'notify', 'remove-checkout', 'set-part-state']);
  assert.ok(!kinds(actions).includes('mark-ready'));
  assert.deepEqual(must(actions, 'request-reviewers').users, ['alice']);
  assert.equal(must(actions, 'notify').notification.kind, 'pr-ready');
});

test('TC-2012 the notice that a part is ready for review names the part', () => {
  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const actions = decide(record(), obsWith(facts({ botReview: review })), cfg, at(20));
  assert.equal(must(actions, 'notify').notification.part, 1);
});

test('TC-330 a merged pull request is DONE and a closed one blocks the part', () => {
  const merged = decide(record('HUMAN_REVIEW'), obsWith(facts({ pr: pullRequest({ state: 'closed', merged: true }) })), cfg, at(20));
  assert.equal(must(merged, 'set-part-state').to, 'DONE');
  const closed = decide(record('HUMAN_REVIEW'), obsWith(facts({ pr: pullRequest({ state: 'closed' }) })), cfg, at(20));
  assert.equal(must(closed, 'set-part-state').to, 'BLOCKED');
});

test('TC-360 the checkout is removed before the action that saves HUMAN_REVIEW or DONE', () => {
  const ready = decide(record(), obsWith(facts({ botReview: { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' } })), cfg, at(20));
  const readyRemove = ready.findIndex((action) => action.kind === 'remove-checkout');
  const readyState = ready.findIndex((action) => action.kind === 'set-part-state' && action.to === 'HUMAN_REVIEW');
  assert.ok(readyRemove >= 0 && readyState > readyRemove, kinds(ready).join(','));
  const merged = decide(record('HUMAN_REVIEW'), obsWith(facts({ pr: pullRequest({ state: 'closed', merged: true }) })), cfg, at(20));
  const doneRemove = merged.findIndex((action) => action.kind === 'remove-checkout');
  const doneState = merged.findIndex((action) => action.kind === 'set-part-state' && action.to === 'DONE');
  assert.ok(doneRemove >= 0 && doneState > doneRemove, kinds(merged).join(','));
});

test('TC-332 the story gets one message with all PR links when the last part waits for people, then DONE', () => {
  const pr = (n: number) => ({ number: n, url: `https://github.yourcompany.example/yourcompany/sample/pull/${String(n)}` });
  const waiting = storyWith('IMPLEMENTING', [part(1, 'DONE', { pr: pr(1) }), part(2, 'HUMAN_REVIEW', { pr: pr(2) })]);
  const actions = decide(waiting, obsWith({}), cfg, at(20));
  assert.deepEqual(kinds(actions), ['post-message', 'notify', 'set-state']);
  assert.match(must(actions, 'post-message').message.body, /pull\/1[\s\S]*pull\/2/);
  assert.equal(must(actions, 'set-state').to, 'HUMAN_REVIEW');
  const done = storyWith('HUMAN_REVIEW', [part(1, 'DONE', { pr: pr(1) }), part(2, 'DONE', { pr: pr(2) })]);
  const end = decide(done, obsWith({}), cfg, at(20));
  assert.deepEqual(kinds(end), ['set-state']);
  assert.equal(must(end, 'set-state').to, 'DONE');
  assert.equal(findAll(decide(storyWith('HUMAN_REVIEW', [part(1, 'HUMAN_REVIEW', { pr: pr(1) })]), obsWith({}), cfg, at(20)), 'set-state').length, 0);
});

test('TC-332 the notice of a story with one pull request has the link of the pull request as its place', () => {
  const url = 'https://github.yourcompany.example/yourcompany/sample/pull/7';
  const waiting = storyWith('IMPLEMENTING', [part(1, 'HUMAN_REVIEW', { pr: { number: 7, url } })]);
  const notice = must(decide(waiting, obsWith({}), cfg, at(20)), 'notify').notification;
  assert.equal(notice.kind, 'story-ready');
  assert.equal(notice.where, url);
  assert.equal(notice.whereRef, undefined);
});

test('TC-332 the notice of a story with two pull requests lists both links and keeps the story as its place', () => {
  const pr = (n: number) => ({ number: n, url: `https://github.yourcompany.example/yourcompany/sample/pull/${String(n)}` });
  const waiting = storyWith('IMPLEMENTING', [part(1, 'HUMAN_REVIEW', { pr: pr(1) }), part(2, 'HUMAN_REVIEW', { pr: pr(2) })]);
  const notice = must(decide(waiting, obsWith({}), cfg, at(20)), 'notify').notification;
  assert.equal(notice.whereRef, 'story');
  assert.match(notice.report ?? '', /pull\/1[\s\S]*pull\/2/);
});

/** A part in FIXING that came from the pull request: its fix unit did not start, or it was released after a failure. */
function fixingFrom(stateBefore: 'PR_REVIEW' | 'HUMAN_REVIEW', extra = counters()) {
  return storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore, pr: { number: 7, url: pullRequest().url }, counters: extra })]);
}

test('a part in FIXING from PR_REVIEW with a failed required check and no outcome gives fix-findings, not gates', () => {
  for (const before of ['PR_REVIEW', 'HUMAN_REVIEW'] as const) {
    const actions = decide(fixingFrom(before), obsWith(facts({ checks: [check('build', 'failure')] })), cfg, at(20));
    assert.deepEqual(kinds(actions), ['create-checkout', 'run-unit'], before);
    assert.equal(must(actions, 'run-unit').promptId, 'fix-findings');
    assert.equal(must(actions, 'run-unit').partCounter, 'ciRounds');
  }
});

test('a part in FIXING from PR_REVIEW with an open bot thread and no outcome gives handle-pr-comment, not gates', () => {
  const actions = decide(fixingFrom('PR_REVIEW'), obsWith(facts({ threads: [thread('bot-1', 'Bot')] })), cfg, at(20));
  assert.deepEqual(kinds(actions), ['create-checkout', 'run-unit']);
  assert.equal(must(actions, 'run-unit').promptId, 'handle-pr-comment');
  assert.equal(must(actions, 'run-unit').ref, 'bot-1');
});

test('a part in FIXING from PR_REVIEW with nothing left on the pull request, or with a saved fix of a thread, runs the gates', () => {
  assert.equal(must(decide(fixingFrom('PR_REVIEW'), obsWith(facts()), cfg, at(20)), 'run-code-gates').stage, 'fix');
  const saved = facts({ threads: [thread('bot-1', 'Bot')], delivery: { pushedAt: PUSHED, headSha: HEAD, pendingThread: { id: 'bot-1', reply: 'Fixed.' } } });
  assert.equal(must(decide(fixingFrom('PR_REVIEW'), obsWith(saved), cfg, at(20)), 'run-code-gates').stage, 'fix');
});

test('a part in FIXING from PR_REVIEW at the CI fix limit is blocked', () => {
  const actions = decide(fixingFrom('PR_REVIEW', counters(0, 3)), obsWith(facts({ checks: [check('build', 'failure')] })), cfg, at(20));
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
});
