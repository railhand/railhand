import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg } from '../builders.ts';
import { must, NOW } from './helpers.ts';
import { obsWith, part, partGates, partRebase, pullRequest, report, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();

function rebasing(revision: number) {
  const record = storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'HUMAN_REVIEW', pr: { number: 7, url: pullRequest().url } })], { revision });
  return record;
}

test('the rebase pull request comment has the same key after a save of the record, so a repeat after a kill posts once', () => {
  const outcomes = [partRebase(1, ['src/a.kt'], 1), partRebase(1, [], 2), partGates(1, 'review', [report(6, 'PASSED')])];
  const first = must(decide(rebasing(5), obsWith({}, { outcomes }), cfg, NOW), 'post-pr-comment');
  const second = must(decide(rebasing(9), obsWith({}, { outcomes }), cfg, NOW), 'post-pr-comment');
  assert.equal(first.idempotencyKey, second.idempotencyKey);
  const later = must(decide(rebasing(9), obsWith({}, { outcomes: [partRebase(1, ['src/a.kt'], 3), partRebase(1, [], 4), partGates(1, 'review', [report(6, 'PASSED')], 2)] }), cfg, NOW), 'post-pr-comment');
  assert.notEqual(later.idempotencyKey, first.idempotencyKey, 'the next rebase has its own key');
});

test('the block notification of a part has the same key after a save, and a new key after a resume', () => {
  const limit = cfg.limits.maxFixRounds;
  const blocking = (revision: number, handled: string[] = []) => {
    const record = storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'PR_REVIEW', counters: { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: limit, replans: 0 } })], { revision });
    record.handled.commentIds.push(...handled);
    return must(decide(record, obsWith({}, { outcomes: [partRebase(1, ['src/a.kt'], 1)] }), cfg, NOW), 'notify').idempotencyKey;
  };
  assert.equal(blocking(3), blocking(8));
  assert.notEqual(blocking(3), blocking(3, ['railhand:TASK-0001:part-01-resumed-1']));
});
