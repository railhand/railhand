import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg, buildObs } from '../builders.ts';
import { must } from './helpers.ts';
import { check, obsWith, part, pullRequest, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();
const PUSHED = '2026-10-28T09:00:00.000Z';
const HEAD = 'a'.repeat(40);
const OWNER = [{ id: 'jdoe', name: 'jdoe' }];

test('AC-314.1 the notice that a pull request is ready goes to the owner, not to the reporter and the assignee', () => {
  const record = storyWith('IMPLEMENTING', [part(1, 'PR_REVIEW', { pr: { number: 7, url: pullRequest().url } })], { owner: 'jdoe' });
  const review = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };
  const host = { botReviewer: 'copilot' as const, reviewers: ['alice'], reviewerTeams: [] };
  const facts = { 1: { number: 1, pr: pullRequest(), requiredChecks: ['build'], checks: [check('build')], host, delivery: { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD }, threads: [], botReview: review } };
  const actions = decide(record, obsWith(facts), cfg, new Date(Date.parse(PUSHED) + 20 * 60_000));
  assert.deepEqual(must(actions, 'notify').notification.recipients, OWNER);
});

test('AC-315.3 the notice that all parts wait for a review goes to the owner', () => {
  const pr = (n: number) => ({ number: n, url: `https://github.yourcompany.example/yourcompany/sample/pull/${String(n)}` });
  const waiting = storyWith('IMPLEMENTING', [part(1, 'HUMAN_REVIEW', { pr: pr(1) })], { owner: 'jdoe' });
  const actions = decide(waiting, buildObs(), cfg, new Date(PUSHED));
  assert.deepEqual(must(actions, 'notify').notification.recipients, OWNER);
});

test('the owner keeps the data of the tracker user when the reporter is the owner', () => {
  const pr = { number: 1, url: 'https://github.yourcompany.example/yourcompany/sample/pull/1' };
  const waiting = storyWith('IMPLEMENTING', [part(1, 'HUMAN_REVIEW', { pr })], { owner: 'jdoe' });
  const reporter = { id: 'jdoe', name: 'John Doe', email: 'jdoe@yourcompany.example' };
  const actions = decide(waiting, buildObs({ issue: { text: 'x', isFinal: false, type: 'Story', reporter } }), cfg, new Date(PUSHED));
  assert.deepEqual(must(actions, 'notify').notification.recipients, [reporter]);
});
