import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReviewThread } from '@railhand/core-api';
import { decide } from '../../src/workflow/decide.ts';
import type { PartObservation } from '../../src/workflow/part-types.ts';
import { buildCfg, buildObs, readyRecord } from '../builders.ts';
import { NOW, find, kinds, must } from './helpers.ts';
import { obsWith, part, partGates, pullRequest, report, storyWith, thread } from './parts-helpers.ts';

const cfg = buildCfg();
const URL = 'https://github.yourcompany.example/yourcompany/sample/pull/7';
const PUSHED = '2026-10-28T09:00:00.000Z';
const copilot = { botReviewer: 'copilot' as const, reviewers: ['alice'], reviewerTeams: ['core'] };
const REPLY = '<!-- railhand:TASK-0001:part-01:reply-1 -->';

function story(state: 'PR_REVIEW' | 'FIXING' | 'GATES' | 'REBASING', patch: Partial<Parameters<typeof part>[2]> = {}, handledThreadIds: string[] = []) {
  return storyWith('IMPLEMENTING', [part(1, state, { pr: { number: 7, url: URL }, handledThreadIds, ...patch })], { kind: 'pr-fix', pullRequestUrl: URL });
}

function at(minutes: number): Date {
  return new Date(Date.parse(PUSHED) + minutes * 60_000);
}

function facts(threads: ReviewThread[], patch: Partial<PartObservation> = {}): Record<number, PartObservation> {
  return { 1: { number: 1, pr: pullRequest({ url: URL }), requiredChecks: [], checks: [], host: copilot, delivery: { pushedAt: PUSHED, headSha: 'a'.repeat(40) }, threads, ...patch } };
}

test('TC-346 a pr-fix story reads the pull request after the knowledge step and runs no analysis', () => {
  const analyzing = readyRecord('ANALYZING', { kind: 'pr-fix', pullRequestUrl: URL });
  const actions = decide(analyzing, buildObs(), cfg, NOW);
  assert.deepEqual(kinds(actions), ['adopt-pr', 'set-state']);
  assert.equal(must(actions, 'adopt-pr').url, URL);
  assert.equal(must(actions, 'set-state').to, 'IMPLEMENTING');
  assert.equal(find(actions, 'run-unit'), undefined);
  const fresh = decide({ ...analyzing, handled: { commentIds: [], fileHashes: {} } }, buildObs(), cfg, NOW);
  assert.deepEqual(kinds(fresh), ['prepare-knowledge']);
});

test('TC-346 a pr-fix story without an accepted pull request URL is blocked', () => {
  for (const pullRequestUrl of [undefined, 'https://other.example/o/r/pull/1']) {
    const record = readyRecord('ANALYZING', { kind: 'pr-fix', ...(pullRequestUrl === undefined ? {} : { pullRequestUrl }) });
    const actions = decide(record, buildObs(), cfg, NOW);
    assert.equal(must(actions, 'set-state').to, 'BLOCKED');
    assert.equal(find(actions, 'adopt-pr'), undefined);
  }
});

test('TC-347 open threads of any author are handled one at a time, with no bot review request and no limit', () => {
  const ours = thread('ours', 'User', { comments: [{ id: 'c1', author: 'jdoe', authorType: 'User', body: 'Please check', createdAt: '2026-10-28T10:00:00Z' }, { id: 'c2', author: 'ai', authorType: 'User', body: `Done.\n\n${REPLY}`, createdAt: '2026-10-28T10:05:00Z' }] });
  const threads = [thread('resolved', 'User', { isResolved: true }), ours, thread('human-1', 'User'), thread('bot-1', 'Bot')];
  const counters = { gateRounds: 0, ciRounds: 0, botRounds: 3, rebaseRounds: 0, replans: 0 };
  const actions = decide(story('PR_REVIEW', { counters }), obsWith(facts(threads), { issue: { text: 'Fix the comments of the pull request.', isFinal: false, type: 'pr-fix' } }), cfg, NOW);
  const unit = must(actions, 'run-unit');
  assert.equal(unit.promptId, 'handle-pr-comment');
  assert.equal(unit.ref, 'human-1');
  assert.equal(unit.variables?.specPart, 'Fix the comments of the pull request.');
  assert.match(unit.variables.pullRequest ?? '', /human-1/);
  assert.equal(find(actions, 'request-bot-review'), undefined);
  assert.equal(must(actions, 'create-checkout').from, 'branch');
  const next = decide(story('PR_REVIEW', { counters }, ['human-1']), obsWith(facts(threads)), cfg, NOW);
  assert.equal(must(next, 'run-unit').ref, 'bot-1');
});

test('TC-347 with no open thread the part goes to human review and the pull request is not touched', () => {
  const threads = [thread('resolved', 'User', { isResolved: true }), thread('human-1', 'User')];
  const actions = decide(story('PR_REVIEW', {}, ['human-1']), obsWith(facts(threads)), cfg, NOW);
  assert.equal(must(actions, 'set-part-state').to, 'HUMAN_REVIEW');
  assert.ok(find(actions, 'notify'));
  assert.ok(find(actions, 'remove-checkout'));
  assert.equal(find(actions, 'open-or-update-pr'), undefined);
  assert.equal(find(actions, 'request-reviewers'), undefined);
  assert.equal(find(actions, 'request-bot-review'), undefined);
});

test('TC-348 after the gates the work is pushed and the thread is answered, with no Gate 6 and no change of the pull request', () => {
  const passed = [report(2, 'PASSED'), report(3, 'PASSED')];
  const pending = { id: 'human-1', reply: 'Fixed.' };
  const gates = decide(story('GATES'), obsWith(facts([], { delivery: { pushedAt: PUSHED, pendingThread: pending } }), { outcomes: [partGates(1, 'pre-pr', passed)] }), cfg, NOW);
  assert.deepEqual(kinds(gates), ['commit-push', 'reply-thread', 'set-part-state']);
  const push = must(gates, 'commit-push');
  assert.equal(push.push, true);
  assert.equal(push.commit.type, 'fix');
  assert.equal(must(gates, 'reply-thread').threadId, 'human-1');
  assert.equal(must(gates, 'set-part-state').to, 'PR_REVIEW');
});

test('TC-348 after a rebase a pr-fix part pushes with force-with-lease, comments and goes back to human review', () => {
  const rebasing = story('REBASING', { stateBefore: 'HUMAN_REVIEW' });
  const actions = decide(rebasing, obsWith(facts([]), { outcomes: [partGates(1, 'pre-pr', [report(2, 'PASSED')])] }), cfg, NOW);
  assert.equal(must(actions, 'commit-push').force, true);
  assert.ok(find(actions, 'post-pr-comment'));
  assert.equal(must(actions, 'set-part-state').to, 'HUMAN_REVIEW');
  assert.equal(find(actions, 'open-or-update-pr'), undefined);
});

test('TC-347 a required check that does not start in time is reported, and the pull request is not rewritten', () => {
  const actions = decide(story('PR_REVIEW'), obsWith(facts([], { requiredChecks: ['build'], checks: [] })), cfg, at(31));
  assert.ok(find(actions, 'post-message'));
  assert.ok(find(actions, 'update-delivery'));
  assert.equal(find(actions, 'open-or-update-pr'), undefined);
});

test('TC-348 a normal story still runs Gate 6 and opens or updates its pull request', () => {
  const passed = [report(2, 'PASSED')];
  const normal = storyWith('IMPLEMENTING', [part(1, 'GATES', { pr: { number: 7, url: URL } })]);
  const review = decide(normal, obsWith(facts([]), { outcomes: [partGates(1, 'pre-pr', passed)] }), cfg, NOW);
  assert.equal(must(review, 'run-code-gates').stage, 'review');
  const pending = { id: 'bot-1', reply: 'Fixed.' };
  const delivered = decide(normal, obsWith(facts([], { delivery: { pushedAt: PUSHED, pendingThread: pending } }), { outcomes: [partGates(1, 'review', passed)] }), cfg, NOW);
  assert.deepEqual(kinds(delivered), ['commit-push', 'open-or-update-pr', 'reply-thread', 'set-part-state']);
  assert.equal(must(delivered, 'commit-push').commit.type, 'feat');
});
