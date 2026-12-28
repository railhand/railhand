import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPartRecord } from '@railhand/core-testkit';
import { decideLead } from '../../src/lead/decide.ts';
import { openRecordsOf, readFailureRecords } from '../../src/lead/records.ts';
import { RunLog } from '../../src/log/run-log.ts';
import type { Failure } from '../../src/lead/types.ts';
import { buildRecord } from '../builders.ts';
import { cfgOf, failureOf, snapOf } from '../lead/helpers.ts';
import { makeLeadHarness } from '../lead/harness.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';

function runLogOf(h: Awaited<ReturnType<typeof makeLeadHarness>>): RunLog {
  return new RunLog(h.paths.runLog('TASK-0001'), { clock: h.clock, masker: h.masker });
}

function transientFailure(round: number): Failure {
  return failureOf({ unitId: `TASK-0001:fix-spec:${String(round)}`, kind: 'transient', system: 'tracker', message: 'HTTP 503' });
}

/** One tick for the failure: the story view comes from the saved record. */
async function tick(h: Awaited<ReturnType<typeof makeLeadHarness>>, failures: Failure[], cfg = h.cfg) {
  const record = await h.record();
  const story = leadStoryOf(record, { outcomes: [], pending: [], extraFailures: failures, events: await h.log() });
  const actions = decideLead(snapOf({ stories: [story] }), cfg, h.clock.now());
  await h.run(actions);
  return actions;
}

test('TC-703 a permanent failure writes a lead-decision event with the rule and the inputs, and blocks the story', async (t) => {
  const h = await makeLeadHarness(t);
  await tick(h, [failureOf({ kind: 'permanent' })]);
  const event = (await h.log()).find((e) => e.kind === 'lead-decision');
  assert.equal(event?.rule, 'LEAD-PERMANENT');
  assert.equal((event.inputs as Record<string, unknown>).errorKind, 'permanent');
  assert.equal((await h.record()).state, 'BLOCKED');
  assert.equal(h.notifier.ofKind('blocked').length, 1);
});

test('TC-704 transient waits are saved as due times and the fix counter does not change', async (t) => {
  const record = buildRecord('SPEC_DRAFTING', { counters: { refinementRounds: 0, specFixRounds: 1, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const h = await makeLeadHarness(t, record);
  const waits: number[] = [];
  for (let round = 1; round <= 3; round += 1) {
    const failure = transientFailure(round);
    await tick(h, [failure]);
    const saved = await h.record();
    const due = saved.due.find((entry) => entry.unit === failure.unitId);
    waits.push((Date.parse(due?.time ?? '') - h.clock.now().getTime()) / 1000);
    h.clock.advance(60_000);
    await tick(h, [failure]);
    assert.equal((await h.record()).counters.specFixRounds, 1);
  }
  assert.deepEqual(waits, [10, 20, 40]);
});

test('TC-724 a failure that is retried and then resolved has three events and the last status resolved', async (t) => {
  const h = await makeLeadHarness(t);
  const failure = transientFailure(1);
  await tick(h, [failure]);
  h.clock.advance(11_000);
  await tick(h, [failure]);
  const events = await h.log();
  const story = leadStoryOf(await h.record(), { outcomes: [{ step: 'unit', ok: true, id: 'TASK-0001:fix-spec:2', seq: 2, promptId: 'fix-spec', round: 2, finishedAt: new Date(h.clock.now().getTime() + 1000).toISOString(), result: {}, runDir: '/x', costUsd: 0 }], pending: [], events });
  assert.equal(story.openRecords.length, 1);
  h.clock.advance(5000);
  await h.run(decideLead(snapOf({ stories: [story] }), cfgOf(), h.clock.now()));
  const [record] = readFailureRecords(await h.log());
  assert.equal(record?.history.length, 3);
  assert.deepEqual(record.history.map((entry) => entry.status), ['waiting', 'retrying', 'resolved']);
  assert.equal(record.status, 'resolved');
});

test('TC-717 an agent advisor that fails turns the ask into a block with LEAD-ADVISOR-FAILED', async (t) => {
  const failing = { id: 'agent', advise: () => Promise.reject(new Error('timed out')) };
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'), { advisor: failing });
  await tick(h, [failureOf({ state: 'IMPLEMENTING' })]);
  const record = await h.record();
  assert.equal(record.state, 'BLOCKED');
  assert.equal(record.decisions[0]?.rule, 'LEAD-ADVISOR-FAILED');
  assert.equal(record.counters.adviceCalls, 1);
});

test('TC-707 at the fix limit the advisor is called only for the report', async (t) => {
  const record = buildRecord('SPEC_DRAFTING', { counters: { refinementRounds: 0, specFixRounds: 3, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const h = await makeLeadHarness(t, record);
  h.fake.queue({ action: 'retry', reason: 'try again', report: 'The advisor report text' });
  await tick(h, [failureOf()]);
  assert.equal(h.fake.incidents.length, 1);
  assert.deepEqual(h.fake.incidents[0]?.allowedActions, ['block']);
  const saved = await h.record();
  assert.equal(saved.state, 'BLOCKED');
  assert.equal(saved.decisions[0]?.rule, 'LEAD-LIMIT');
  // The text of the advisor is the proposed next step. The five parts of AC-705.1 are always built in code.
  const report = h.notifier.ofKind('blocked')[0]?.report ?? '';
  assert.match(report, /## Proposed next step \(a proposal, not an action\)\nThe advisor report text\n/);
  assert.match(report, /## What you can do/);
});

test('TC-709 a failure of part 1 blocks only that part', async (t) => {
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'CODING' }), buildPartRecord({ number: 2, state: 'CODING' })] });
  const h = await makeLeadHarness(t, record);
  await tick(h, [failureOf({ kind: 'permanent', partNumber: 1, unitId: 'TASK-0001-01:implement-part:1', step: 'implement-part', state: 'CODING' })]);
  const saved = await h.record();
  assert.equal(saved.state, 'IMPLEMENTING');
  assert.deepEqual(saved.parts.map((p) => p.state), ['BLOCKED', 'CODING']);
  assert.equal(saved.parts[0]?.stateBefore, 'CODING');
});

test('TC-723 a block without an advisor has the five parts of the report', async (t) => {
  const record = buildRecord('IMPLEMENTING', { pullRequestUrl: 'https://github.yourcompany.example/o/r/pull/7', parts: [buildPartRecord({ number: 1, subTaskKey: 'TASK-0002', branch: 'ai/task-0002' })] });
  const h = await makeLeadHarness(t, record, { config: { teamLead: { advisor: 'none' } } });
  await tick(h, [failureOf({ logExcerpt: 'error: build failed', state: 'IMPLEMENTING' })], cfgOf({ teamLead: { advisor: 'none' } }));
  const report = h.notifier.ofKind('blocked')[0]?.report ?? '';
  for (const part of ['Goal and step', 'already done outside', 'Why it stopped', 'Proposed next step (a proposal', 'What you can do', 'TASK-0002', 'ai/task-0002', 'error: build failed', 'railhand resume']) assert.ok(report.includes(part), part);
  const message = h.tracker.calls.of('postMessage').length > 0;
  assert.ok(message);
});

test('a retry-with-hint decision is saved before the run and the hint is found for the next unit', async (t) => {
  const h = await makeLeadHarness(t);
  h.fake.queue({ action: 'retry-with-hint', reason: 'clear mistake', hint: 'read the file first', report: 'r' });
  await tick(h, [failureOf({ state: 'IMPLEMENTING' })]);
  const saved = await h.record();
  assert.equal(saved.decisions[0]?.action, 'retry-with-hint');
  assert.equal(saved.decisions[0].applied, true);
  assert.ok(saved.handled.commentIds.includes('TASK-0001:fix-spec:1'));
  const { leadHintFor } = await import('../../src/lead/apply-decision.ts');
  assert.equal(leadHintFor(saved, 'TASK-0001:fix-spec:2'), 'read the file first');
});

test('the kill switch stops runs, a breaker notifies once, and a restart is counted', async (t) => {
  const h = await makeLeadHarness(t);
  await h.run([{ type: 'stop-run', storyKey: 'TASK-0001', unit: 'u1', rule: 'LEAD-KILL-SWITCH' }, { type: 'restart', storyKey: 'TASK-0001', unit: 'u2', count: 2 }, { type: 'breaker', state: { system: 'tracker', failures: 5, status: 'open', since: h.clock.now().toISOString() }, event: 'opened' }]);
  assert.deepEqual(h.stopped, ['u1']);
  assert.equal((await h.record()).counters.restarts.u2, 2);
  assert.equal(h.notifier.ofKind('breaker').length, 1);
  assert.equal(h.breakers.states()[0]?.status, 'open');
});

test('TC-731 a cancel closes the open failure records of the story with the status cancelled and keeps the closed ones', async (t) => {
  const h = await makeLeadHarness(t);
  const log = runLogOf(h);
  await log.append({ kind: 'failure-record', recordId: 'F-open', status: 'retrying', storyKey: 'TASK-0001', unit: 'TASK-0001:implement-part:1', step: 'implement-part', what: 'error', errorKind: 'agent', message: 'The plan is wrong', attempt: 1, limit: 3, logExcerpt: '' });
  await log.append({ kind: 'failure-record', recordId: 'F-wait', status: 'waiting', storyKey: 'TASK-0001', unit: 'TASK-0001:fix-spec:1', step: 'fix-spec', what: 'error', errorKind: 'transient', message: 'HTTP 503', attempt: 1, logExcerpt: '' });
  await log.append({ kind: 'failure-record', recordId: 'F-done', status: 'resolved', storyKey: 'TASK-0001', unit: 'TASK-0001:analyze-requirements:1', step: 'analyze-requirements', what: 'error', errorKind: 'agent', message: 'old', attempt: 1, logExcerpt: '' });
  await log.append({ kind: 'failure-record', recordId: 'F-blocked', status: 'blocked', storyKey: 'TASK-0001', unit: 'TASK-0001:write-spec:1', step: 'write-spec', what: 'error', errorKind: 'permanent', message: 'old', attempt: 1, logExcerpt: '' });
  await h.executor.execute([{ kind: 'set-state', storyKey: 'TASK-0001', to: 'CANCELLED', reason: 'cancel', idempotencyKey: 'cancel-1' }]);
  const byId = new Map(readFailureRecords(await h.log()).map((record) => [record.id, record]));
  assert.equal(byId.get('F-open')?.status, 'cancelled');
  assert.equal(byId.get('F-wait')?.status, 'cancelled');
  assert.equal(byId.get('F-done')?.status, 'resolved');
  assert.equal(byId.get('F-blocked')?.status, 'blocked');
  assert.equal(byId.get('F-open')?.history.at(-1)?.reason, 'The story was cancelled.');
  assert.equal(openRecordsOf([...byId.values()]).length, 0);
});

test('TC-731 a state change that is not a cancel leaves the open failure records open', async (t) => {
  const h = await makeLeadHarness(t);
  await runLogOf(h).append({ kind: 'failure-record', recordId: 'F-open', status: 'retrying', storyKey: 'TASK-0001', unit: 'TASK-0001:implement-part:1', step: 'implement-part', what: 'error', errorKind: 'agent', message: 'The plan is wrong', attempt: 1, logExcerpt: '' });
  await h.executor.execute([{ kind: 'set-state', storyKey: 'TASK-0001', to: 'BLOCKED', reason: 'test', idempotencyKey: 'block-1' }]);
  assert.equal(readFailureRecords(await h.log())[0]?.status, 'retrying');
});

test('TC-737 a story that is done closes its open failure records with the status resolved and keeps the blocked ones', async (t) => {
  const h = await makeLeadHarness(t);
  const log = runLogOf(h);
  for (const [recordId, status] of [['F-open', 'retrying'], ['F-wait', 'waiting'], ['F-blocked', 'blocked']] as const) {
    await log.append({ kind: 'failure-record', recordId, status, storyKey: 'TASK-0001', unit: 'TASK-0001:lead', step: 'lead', what: 'error', errorKind: 'unknown', message: 'EPERM', attempt: 1, logExcerpt: '' });
  }
  await h.executor.execute([{ kind: 'set-state', storyKey: 'TASK-0001', to: 'DONE', reason: 'every part is done', idempotencyKey: 'done-1' }]);
  const byId = new Map(readFailureRecords(await h.log()).map((record) => [record.id, record]));
  assert.equal(byId.get('F-open')?.status, 'resolved');
  assert.equal(byId.get('F-wait')?.status, 'resolved');
  assert.equal(byId.get('F-blocked')?.status, 'blocked');
  assert.equal(byId.get('F-open')?.history.at(-1)?.reason, 'The story is done.');
  assert.equal(byId.get('F-blocked')?.history.length, 1);
});

test('TC-723 a block of a failure that has no log excerpt shows the message of the failure under "Why it stopped"', async (t) => {
  const h = await makeLeadHarness(t);
  await tick(h, [failureOf({ kind: 'permanent', message: 'The pull request https://github.yourcompany.example/o/r/pull/9 is closed', state: 'IMPLEMENTING' })]);
  const report = h.notifier.ofKind('blocked')[0]?.report ?? '';
  const why = report.split('## Why it stopped')[1]?.split('## Proposed next step')[0] ?? '';
  assert.match(why, /pull\/9 is closed/);
});
