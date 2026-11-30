import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg, buildRecord } from '../builders.ts';
import { makeLeadHarness } from '../lead/harness.ts';
import { obsWith, partRebase } from '../workflow/parts-helpers.ts';
import { KEY, partOf, setupStory } from './part-setup.ts';

const cfg = buildCfg();

test('a part that is blocked in REBASING returns to the state before the rebase after resume (AC-316.3, AC-318.2)', async (t) => {
  const limit = cfg.limits.maxFixRounds;
  const part = partOf(1, { state: 'REBASING', stateBefore: 'HUMAN_REVIEW', counters: { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: limit, replans: 0 } });
  const h = await setupStory(t, 'IMPLEMENTING', [part]);
  const conflict = partRebase(1, ['src/a.kt']);
  await h.executor.execute(decide(await h.record(KEY), obsWith({}, { outcomes: [conflict] }), cfg, h.clock.now()));
  const blocked = (await h.record(KEY)).parts[0];
  assert.equal(blocked?.state, 'BLOCKED');
  assert.equal(blocked.stateBefore, 'REBASING');
  h.clock.advance(1000);
  await h.executor.execute(decide(await h.record(KEY), obsWith({}, { signals: [{ kind: 'resume' }] }), cfg, h.clock.now()));
  const resumed = (await h.record(KEY)).parts[0];
  assert.equal(resumed?.state, 'REBASING');
  assert.equal(resumed.stateBefore, 'HUMAN_REVIEW', 'the state before the rebase is kept, so the part does not fall back to PR_REVIEW');
  assert.equal(resumed.counters.rebaseRounds, 0);
});

test('the Team Lead block of a part in FIXING keeps the state that FIXING came from', async (t) => {
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING', { parts: [partOf(1, { state: 'FIXING', stateBefore: 'PR_REVIEW' })] }));
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
  await h.run([{ type: 'block', storyKey: KEY, rule: 'LEAD-LIMIT', reason: 'limit', reportBy: 'template', inputs: {}, partNumber: 1 }]);
  assert.equal((await h.record(KEY)).parts[0]?.stateBefore, 'FIXING');
  h.clock.advance(1000);
  await h.executor.execute(decide(await h.record(KEY), obsWith({}, { signals: [{ kind: 'resume' }] }), cfg, h.clock.now()));
  const resumed = (await h.record(KEY)).parts[0];
  assert.deepEqual([resumed?.state, resumed?.stateBefore], ['FIXING', 'PR_REVIEW']);
});
