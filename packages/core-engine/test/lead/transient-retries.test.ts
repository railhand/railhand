import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideLead } from '../../src/lead/decide.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';
import type { Failure } from '../../src/lead/types.ts';
import { buildRecord } from '../builders.ts';
import { cfgOf, failureOf, ofType, snapOf, NOW } from './helpers.ts';
import { makeLeadHarness } from './harness.ts';

const STEPS = ['analyze-requirements', 'fix-spec', 'plan-parts'];

function transient(step: string, round: number): Failure {
  return failureOf({ unitId: `TASK-0001:${step}:${String(round)}`, step, kind: 'transient', message: 'HTTP 503', system: 'tracker' });
}

test('three unit families that fail in turn all stop at maxTransientRetries, although the 20 decisions of the record forget the old ones', async (t) => {
  const limit = 8;
  const config = { teamLead: { maxTransientRetries: limit } };
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'), { config });
  const cfg = cfgOf(config);
  const tick = async (failure: Failure) => {
    const story = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [failure], events: await h.log() });
    return decideLead(snapOf({ stories: [story] }), cfg, h.clock.now());
  };
  for (let round = 1; round <= limit; round += 1) {
    for (const step of STEPS) {
      const actions = await tick(transient(step, round));
      assert.equal(ofType(actions, 'resolve')[0]?.choice.rule, 'LEAD-TRANSIENT', `${step} round ${String(round)} retries`);
      await h.run(actions);
    }
  }
  const record = await h.record();
  assert.equal(record.decisions.length, 20, 'the record keeps only the last 20 decisions');
  assert.equal(record.decisions.filter((decision) => decision.unit.includes(':analyze-requirements:')).length < limit, true, 'old decisions of the first family are gone');
  assert.deepEqual(record.counters.transientRetries, Object.fromEntries(STEPS.map((step) => [`TASK-0001:${step}`, limit])));
  for (const step of STEPS) {
    assert.equal(ofType(await tick(transient(step, limit + 1)), 'block')[0]?.rule, 'LEAD-TRANSIENT-LIMIT', `${step} stops at the limit`);
  }
});

test('the block at the retry limit clears the count of its family, so a resumed unit has all retries again', async (t) => {
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'));
  const record = await h.record();
  record.counters.transientRetries = { 'TASK-0001:fix-spec': 10, 'TASK-0001:plan-parts': 2 };
  await h.save(record);
  const cfg = cfgOf();
  const story = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [transient('fix-spec', 11)], events: [] });
  const actions = decideLead(snapOf({ stories: [story] }), cfg, NOW);
  assert.equal(ofType(actions, 'block')[0]?.rule, 'LEAD-TRANSIENT-LIMIT');
  await h.run(actions);
  const saved = await h.record();
  assert.equal(saved.state, 'BLOCKED');
  assert.deepEqual(saved.counters.transientRetries, { 'TASK-0001:plan-parts': 2 }, 'only the blocked family is cleared');
  await h.save({ ...saved, state: 'IMPLEMENTING' });
  const again = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [transient('fix-spec', 12)], events: [] });
  assert.equal(ofType(decideLead(snapOf({ stories: [again] }), cfg, NOW), 'resolve')[0]?.choice.rule, 'LEAD-TRANSIENT');
});

test('a family that ended well loses its count when the failure record is closed', async (t) => {
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'));
  const record = await h.record();
  record.counters.transientRetries = { 'TASK-0001:fix-spec': 3, 'TASK-0001:plan-parts': 2 };
  await h.save(record);
  await h.run([{ type: 'close-record', storyKey: 'TASK-0001', recordId: 'F-1', family: 'TASK-0001:fix-spec' }]);
  assert.deepEqual((await h.record()).counters.transientRetries, { 'TASK-0001:plan-parts': 2 });
});
