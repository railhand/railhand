import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPartRecord } from '@railhand/core-testkit';
import { OrchError } from '@railhand/core-api';
import { runLeadAction } from '../../src/actions/lead-actions.ts';
import { stepBreaker, closedBreaker } from '../../src/lead/breaker.ts';
import { tierOf } from '../../src/lead/priority.ts';
import { buildRecord } from '../builders.ts';
import { NOW, after, cfgOf, failureOf } from '../lead/helpers.ts';
import { makeLeadHarness } from '../lead/harness.ts';

test('a replan sends the part back to PLANNING and counts the replan', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'CODING' })] });
  const h = await makeLeadHarness(t, record);
  const failure = failureOf({ unitId: 'TASK-0001-01:implement-part:1', partNumber: 1, step: 'implement-part', state: 'CODING', planProblem: { reason: 'no such file', missing: ['a.ts'] } });
  h.fake.queue({ action: 'replan', reason: 'the plan names a missing file', report: 'r' });
  await h.run([{ type: 'ask', storyKey: 'TASK-0001', failure, rule: 'LEAD-ASK', counters: { fixRounds: 0, adviceCalls: 0, transientRetries: 0, restarts: 0, replans: 0 }, inputs: {} }]);
  const saved = await h.record();
  assert.equal(saved.parts[0]?.state, 'PLANNING');
  assert.equal(saved.parts[0].counters.replans, 1);
  assert.equal(saved.decisions[0]?.rule, 'ai');
  assert.equal(saved.decisions[0].applied, true);
});

test('a part that needs a 4th replan is blocked with LEAD-LIMIT and the people are told', async (t) => {
  const counters = { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 3 };
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'CODING', counters })] });
  const h = await makeLeadHarness(t, record);
  const failure = failureOf({ unitId: 'TASK-0001-01:implement-part:1', partNumber: 1, step: 'implement-part', state: 'CODING', planProblem: { reason: 'no such file', missing: ['a.ts'] } });
  h.fake.queue({ action: 'replan', reason: 'the plan names a missing file', report: 'r' });
  await h.run([{ type: 'ask', storyKey: 'TASK-0001', failure, rule: 'LEAD-ASK', counters: { fixRounds: 0, adviceCalls: 0, transientRetries: 0, restarts: 0, replans: 3 }, inputs: {} }]);
  const saved = await h.record();
  assert.equal(saved.parts[0]?.state, 'BLOCKED');
  assert.equal(saved.parts[0].counters.replans, 3);
  assert.equal(saved.decisions[0]?.rule, 'LEAD-LIMIT');
  assert.equal(saved.decisions[0].action, 'block');
  assert.equal(h.notifier.ofKind('blocked').length, 1);
});

test('a release of a transient spec fix leaves the fix round as it is (a failed unit counts no round), and wait, note and close handlers write their records', async (t) => {
  const record = buildRecord('SPEC_DRAFTING', { counters: { refinementRounds: 0, specFixRounds: 2, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const h = await makeLeadHarness(t, record);
  const failure = failureOf({ kind: 'transient', unitId: 'TASK-0001:fix-spec:2' });
  await h.save({ ...(await h.record()), decisions: [{ time: NOW.toISOString(), unit: failure.unitId, rule: 'LEAD-TRANSIENT', action: 'wait', reason: 'x', applied: true }] });
  await h.run([{ type: 'release', storyKey: 'TASK-0001', failure }]);
  assert.equal((await h.record()).counters.specFixRounds, 2);
  await h.run([{ type: 'wait', storyKey: 'TASK-0001', unit: 'u9', until: after(5000).toISOString(), rule: 'LEAD-TRANSIENT', reason: '429' }, { type: 'note', storyKey: 'TASK-0001', marker: 'railhand:TASK-0001:budget-not-verified', event: 'budget-not-verified', details: {} }, { type: 'close-record', storyKey: 'TASK-0001', recordId: 'F-1', family: 'TASK-0001:fix-spec' }]);
  const saved = await h.record();
  assert.ok(saved.due.some((entry) => entry.unit === 'u9'));
  assert.ok(saved.handled.commentIds.includes('railhand:TASK-0001:budget-not-verified'));
  assert.ok((await h.log()).some((event) => event.kind === 'budget-not-verified'));
});

test('a restart limit and a budget block write a failure record, and a breaker that closes notifies', async (t) => {
  const h = await makeLeadHarness(t);
  await h.run([{ type: 'block', storyKey: 'TASK-0001', rule: 'LEAD-RESTART-LIMIT', reason: 'restart-limit: cut off 3 times', reportBy: 'template', inputs: {} }]);
  const events = (await h.log()).filter((event) => event.kind === 'failure-record');
  assert.equal(events[0]?.what, 'crash loop');
  assert.equal((await h.record()).state, 'BLOCKED');
  await h.run([{ type: 'breaker', state: closedBreaker('tracker'), event: 'closed' }]);
  assert.equal(h.notifier.ofKind('breaker').length, 1);
  assert.equal(h.breakers.states().length, 0);
});

test('a part with a sub-task is blocked in the tracker too', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'CODING' })] });
  const h = await makeLeadHarness(t, record);
  const sub = await h.tracker.upsertSubTask('TASK-0001', { number: 1, title: '[AI] 01 Part', description: 'd', state: 'CODING', specHash: 'x', requirementIds: [], dependsOn: [] });
  const saved = await h.record();
  saved.parts[0] = { ...buildPartRecord({ number: 1, state: 'CODING' }), subTaskKey: sub.key };
  await h.save(saved);
  await h.run([{ type: 'block', storyKey: 'TASK-0001', partNumber: 1, rule: 'LEAD-NO-PROGRESS', reason: 'no-progress: x', reportBy: 'template', inputs: {} }]);
  assert.equal((await h.record()).parts[0]?.state, 'BLOCKED');
  assert.ok(h.tracker.calls.of('setStatus').some((call) => call.args[1] === 'BLOCKED'));
});

test('an action without a Team Lead runtime fails with a permanent error', async () => {
  const ctx = { options: {} } as unknown as Parameters<typeof runLeadAction>[0];
  await assert.rejects(runLeadAction(ctx, { kind: 'lead', storyKey: 'TASK-0001', action: { type: 'stop-run', storyKey: 'TASK-0001', unit: 'u', rule: 'LEAD-KILL-SWITCH' } }), (error: unknown) => error instanceof OrchError && error.kind === 'permanent');
});

test('tierOf maps the states of FR-707', () => {
  assert.deepEqual((['PR_REVIEW', 'REBASING', 'REVIEWING', 'CODING', 'PLANNING', 'SPEC_DRAFTING', 'ANALYZING'] as const).map((state) => tierOf({ state })), [1, 1, 2, 3, 4, 5, 6]);
  assert.equal(tierOf({ state: 'FIXING', openPullRequest: true }), 1);
});

test('a half-open breaker handles a failed test unit', () => {
  const cfg = cfgOf();
  const half = { system: 'tracker', failures: 5, status: 'half-open' as const, testUnit: 'u', testSince: NOW.toISOString() };
  assert.equal(stepBreaker(half, { newFailures: 1, successes: 0 }, cfg, after(1000)).state.status, 'open');
  assert.equal(stepBreaker(half, { newFailures: 0, successes: 0 }, cfg, after(11 * 60_000)).state.testUnit, undefined);
  assert.equal(stepBreaker({ ...half, status: 'open', since: NOW.toISOString() }, { newFailures: 0, successes: 0 }, cfg, after(11 * 60_000)).state.status, 'half-open');
});

test('TC-739 the decision after the advisor keeps the rule that asked it (LEAD-STALL) in its inputs', async (t) => {
  const h = await makeLeadHarness(t, buildRecord('SPEC_DRAFTING'));
  const failure = failureOf({ outcome: 'stalled' });
  h.fake.queue({ action: 'retry', reason: 'try again', report: 'r' });
  await h.run([{ type: 'ask', storyKey: 'TASK-0001', failure, rule: 'LEAD-STALL', counters: { fixRounds: 0, adviceCalls: 0, transientRetries: 0, restarts: 0, replans: 0 }, inputs: { unit: failure.unitId } }]);
  const decision = (await h.log()).find((event) => event.kind === 'lead-decision' && event.action === 'retry');
  assert.equal(decision?.rule, 'ai');
  assert.deepEqual(decision.inputs, { unit: 'TASK-0001:fix-spec:1', askRule: 'LEAD-STALL' });
});
