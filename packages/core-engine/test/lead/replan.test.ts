import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { pendingOutcomes } from '../../src/actions/outcomes.ts';
import { decide } from '../../src/workflow/decide.ts';
import { planPassedMarker } from '../../src/workflow/ids.ts';
import type { Outcome } from '../../src/workflow/types.ts';
import { saveOutcome, readOutcomes } from '../../src/actions/outcomes.ts';
import { buildCfg, buildObs, buildPartRecord, buildRecord, buildSpec } from '../builders.ts';
import { failureOf } from './helpers.ts';
import { makeLeadHarness } from './harness.ts';
import type { LeadHarness } from './harness.ts';
import type { LeadAction } from '../../src/lead/types.ts';

const KEY = 'TASK-0001';
const FIX = `${KEY}-01:fix-gate:1`;
const planProblem = { reason: 'class Foo does not exist', missing: ['Foo'] };

/** A part in FIXING with the outcomes of its code unit, its failed gates and a fix unit that reports a plan problem. */
async function partWithPlanProblem(h: LeadHarness): Promise<void> {
  const dir = h.paths.storyDir(KEY);
  const base = { partNumber: 1, round: 1, ok: true as const };
  const result = { summary: 's', changedFiles: [], notes: [] };
  await saveOutcome(dir, { ...base, id: `${KEY}-01:implement-part:1`, promptId: 'implement-part', step: 'unit', result, runDir: 'run', costUsd: 0 }, h.clock.now());
  await saveOutcome(dir, { ...base, id: `${KEY}-01:gates-fix:1`, promptId: 'gates-fix', step: 'gates', results: [] }, h.clock.now());
  await saveOutcome(dir, { ...base, id: FIX, promptId: 'fix-gate', step: 'unit', result: { ...result, planProblem }, runDir: 'run', costUsd: 0 }, h.clock.now());
}

async function pendingOf(h: LeadHarness): Promise<Outcome[]> {
  return pendingOutcomes(await readOutcomes(h.paths.storyDir(KEY)), await h.record());
}

test('a replan after a plan problem of a fix unit uses all outcomes of the part, so the next decision writes a new plan', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'FIXING', stateBefore: 'GATES', subTaskKey: `${KEY}-01` })] });
  record.handled.commentIds.push(planPassedMarker(KEY, 1));
  const h = await makeLeadHarness(t, record);
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
  await partWithPlanProblem(h);
  const failure = failureOf({ unitId: FIX, step: 'fix-gate', partNumber: 1, state: 'FIXING', message: planProblem.reason, planProblem });
  const replan: LeadAction = { type: 'resolve', storyKey: KEY, failure, choice: { rule: 'ai', action: 'replan', reason: 'the plan is wrong' }, saved: false, inputs: {} };
  await h.run([replan]);
  // The process stopped before the decision was marked as applied, so the same replan runs again.
  await h.run([{ ...replan, saved: true }]);
  const after = await h.record();
  assert.equal(after.parts[0]?.state, 'PLANNING');
  assert.equal(after.parts[0].counters.replans, 1);
  const pending = await pendingOf(h);
  assert.deepEqual(pending.map((outcome) => outcome.id), []);
  const actions = decide(after, buildObs({ outcomes: pending, spec: buildSpec(), parts: { 1: { number: 1 } } }), buildCfg(), h.clock.now());
  assert.deepEqual(actions.flatMap((action) => (action.kind === 'run-unit' ? [action.promptId] : [])), ['write-plan']);
});
