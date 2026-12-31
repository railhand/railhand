import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Finding } from '@railhand/core-api';
import { decideLead } from '../../src/lead/decide.ts';
import { noProgressReason } from '../../src/lead/health.ts';
import { leadStoryOf, loopsOf } from '../../src/lead/snapshot.ts';
import type { GateReport } from '../../src/engine/services.ts';
import { buildRecord } from '../builders.ts';
import { partGates, report } from '../workflow/parts-helpers.ts';
import { cfgOf, failureOf, NOW, snapOf } from './helpers.ts';
import { makeLeadHarness } from './harness.ts';

function failed(gate: GateReport['gate'] = 3): GateReport[] {
  return [report(gate, 'FAILED')];
}

test('a pass ends the fix loop, so a later loop is not blocked by the rounds of an older one', () => {
  // An old loop that had no progress at the first rounds, a pass, then a new problem: two failed rounds are not yet a loop without progress.
  const outcomes = [partGates(1, 'fix', failed(), 1), partGates(1, 'fix', [report(3, 'PASSED')], 2), partGates(1, 'fix', failed(), 3), partGates(1, 'fix', failed(), 4)];
  const loops = loopsOf(outcomes);
  assert.deepEqual(loops.map((loop) => loop.counts), [[1, 1]]);
  assert.equal(noProgressReason(loops[0] ?? { counts: [], fingerprints: [], open: false }), undefined);
});

test('the stages of a part are separate loops: the fix stage and Gate 6 do not mix their rounds', () => {
  const outcomes = [partGates(1, 'fix', failed(), 1), partGates(1, 'review', failed(6), 1), partGates(1, 'fix', failed(), 2), partGates(1, 'review', failed(6), 2)];
  const loops = loopsOf(outcomes);
  assert.deepEqual(loops.map((loop) => [loop.partNumber, loop.counts]).sort(), [[1, [1, 1]], [1, [1, 1]]]);
  assert.equal(loops.every((loop) => noProgressReason(loop) === undefined), true);
  const three = loopsOf([...outcomes, partGates(1, 'fix', failed(), 3)]);
  assert.equal(three.filter((loop) => noProgressReason(loop) !== undefined).length, 1, 'three failed rounds of the same stage are a loop without progress');
});

test('the loop of one part does not hide the loop of another part', () => {
  const outcomes = [partGates(1, 'fix', failed(), 1), partGates(2, 'fix', [report(3, 'PASSED')], 1), partGates(1, 'fix', failed(), 2), partGates(2, 'fix', failed(), 2), partGates(1, 'fix', failed(), 3)];
  const story = leadStoryOf(buildRecord('IMPLEMENTING'), { outcomes, pending: [], events: [] });
  assert.deepEqual(story.loops.filter((loop) => noProgressReason(loop) !== undefined).map((loop) => loop.partNumber), [1]);
});

test('the last failure is kept for each unit family: a failure of another part neither hides nor triggers LEAD-SAME-FAILURE', async (t) => {
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'), { config: { teamLead: { advisor: 'agent' } } });
  h.fake.queue({ action: 'retry', reason: 'try again', report: 'r' });
  h.fake.queue({ action: 'retry', reason: 'try again', report: 'r' });
  h.fake.queue({ action: 'retry', reason: 'try again', report: 'r' });
  const cfg = cfgOf({ teamLead: { advisor: 'agent' } });
  const tick = async (failure: ReturnType<typeof failureOf>) => {
    const record = await h.record();
    const story = leadStoryOf(record, { outcomes: [], pending: [], extraFailures: [failure], events: await h.log() });
    const actions = decideLead(snapOf({ stories: [story] }), cfg, h.clock.now());
    await h.run(actions);
    return actions;
  };
  const a1 = failureOf({ unitId: 'TASK-0001-01:implement-part:1', step: 'implement-part', partNumber: 1, message: 'Build failed in module a: 3 errors' });
  const b1 = failureOf({ unitId: 'TASK-0001-02:implement-part:1', step: 'implement-part', partNumber: 2, message: 'Build failed in module a: 3 errors' });
  const a2 = failureOf({ unitId: 'TASK-0001-01:implement-part:2', step: 'implement-part', partNumber: 1, message: 'Build failed in module a: 9 errors' });
  const first = await tick(a1);
  assert.equal(first.some((action) => action.type === 'block'), false);
  const other = await tick(b1);
  assert.equal(other.some((action) => action.type === 'block'), false, 'part 2 has no earlier failure of its own');
  const again = await tick(a2);
  const block = again.find((action) => action.type === 'block');
  assert.equal(block?.type === 'block' ? block.rule : undefined, 'LEAD-SAME-FAILURE', 'the failure of part 1 came again, although part 2 failed in between');
  assert.equal(NOW.getTime() > 0, true);
});

/** A finding with its own rule ID, so each one has its own fingerprint. */
function highFinding(ruleId: string): Finding {
  return { id: ruleId, severity: 'HIGH', ruleId, quote: ruleId, text: ruleId, fix: 'fix it' };
}

/** A Gate 6 report with the findings of a core review and of a plugin review check. Only the core findings can fail it (AC-409.4). */
function gate6(core: readonly string[], plugin: readonly string[]): GateReport[] {
  const reviews = [
    { id: 'review-code-spec', origin: 'core' as const, findings: core.map(highFinding), dropped: 0, costUsd: 0 },
    { id: 'house-rules', origin: 'plugin' as const, findings: plugin.map(highFinding), dropped: 0, costUsd: 0 },
  ];
  return [report(6, core.length > 0 ? 'FAILED' : 'PASSED', { reviews, findings: reviews.flatMap((review) => review.findings) })];
}

test('TC-646 a finding of a plugin review check is not a problem of the fix loop, so it never blocks the part', () => {
  const passed = loopsOf([partGates(1, 'review', gate6(['CORE-1'], ['PLUG-1']), 1), partGates(1, 'review', gate6([], ['PLUG-1']), 2)]);
  assert.deepEqual(passed, [], 'the passed round ends the loop');
  // The plugin finding comes back in each round, but each round has another core finding.
  const failed = loopsOf([partGates(1, 'review', gate6(['CORE-1'], ['PLUG-1']), 1), partGates(1, 'review', gate6(['CORE-2'], ['PLUG-1']), 2)]);
  assert.deepEqual(failed.map((loop) => loop.counts), [[2, 2]], 'the failed gate and the core finding');
  assert.equal(noProgressReason(failed[0] ?? { counts: [], fingerprints: [], open: false }), undefined);
});
