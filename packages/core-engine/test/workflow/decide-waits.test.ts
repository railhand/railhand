import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import type { PartObservation } from '../../src/workflow/part-types.ts';
import { buildCfg } from '../builders.ts';
import { find, findAll, must } from './helpers.ts';
import { check, obsWith, part, pullRequest, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();
const PUSHED = '2026-10-28T09:00:00.000Z';
const HEAD = 'a'.repeat(40);
const copilot = { botReviewer: 'copilot' as const, reviewers: [], reviewerTeams: [] };

function at(minutes: number): Date {
  return new Date(Date.parse(PUSHED) + minutes * 60_000);
}

function facts(patch: Partial<PartObservation> = {}): Record<number, PartObservation> {
  return { 1: { number: 1, pr: pullRequest(), requiredChecks: ['build'], checks: [check('build')], host: copilot, delivery: { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD }, threads: [], ...patch } };
}

const record = () => storyWith('IMPLEMENTING', [part(1, 'PR_REVIEW', { pr: { number: 7, url: pullRequest().url } })]);

test('a required check that stays in progress blocks the part after the limit and tells the people (NFR-05)', () => {
  const running = facts({ checks: [check('build', 'success', 'in_progress')] });
  assert.deepEqual(decide(record(), obsWith(running), cfg, at(60)), [], 'it waits before the limit');
  const limit = cfg.ci.waitMinutes * 4;
  const actions = decide(record(), obsWith(running), cfg, at(limit + 1));
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
  assert.equal(must(actions, 'notify').notification.kind, 'blocked');
  assert.match(must(actions, 'notify').notification.report ?? '', /still runs/);
});

test('after a resume the wait for the running check starts again, so the part is not blocked at once', () => {
  const running = facts({ checks: [check('build', 'success', 'in_progress')] });
  const resumedAt = at(200).toISOString();
  const waiting = facts({ checks: [check('build', 'success', 'in_progress')], delivery: { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD, waitSince: resumedAt } });
  assert.equal(must(decide(record(), obsWith(running), cfg, at(210)), 'set-part-state').to, 'BLOCKED');
  assert.deepEqual(decide(record(), obsWith(waiting), cfg, at(210)), []);
});

test('a bot review that never comes blocks the part after the limit', () => {
  const requestedAt = at(10).toISOString();
  const quiet = facts({ delivery: { pushedAt: PUSHED, headSha: HEAD, botRequestedFor: HEAD, botRequestedAt: requestedAt } });
  const limit = cfg.ci.waitMinutes * 2;
  assert.deepEqual(decide(record(), obsWith(quiet), cfg, at(10 + limit - 1)), []);
  const actions = decide(record(), obsWith(quiet), cfg, at(10 + limit + 1));
  assert.equal(must(actions, 'set-part-state').to, 'BLOCKED');
  assert.match(must(actions, 'notify').notification.report ?? '', /bot review did not come/);
  assert.equal(find(actions, 'mark-ready'), undefined);
});

test('a resume of a part with a pull request saves the time that the waits start from', () => {
  const blocked = storyWith('IMPLEMENTING', [part(1, 'BLOCKED', { stateBefore: 'PR_REVIEW', pr: { number: 7, url: pullRequest().url } })]);
  const actions = decide(blocked, obsWith({ 1: { number: 1, signals: [{ kind: 'resume' }] } }), cfg, at(300));
  assert.equal(must(actions, 'set-part-state').to, 'PR_REVIEW');
  assert.deepEqual(findAll(actions, 'update-delivery').map((action) => action.patch), [{ waitSince: at(300).toISOString() }]);
});
