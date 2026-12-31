import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideLead } from '../../src/lead/decide.ts';
import { messageFingerprint } from '../../src/lead/failures.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';
import type { LeadAction } from '../../src/lead/types.ts';
import { buildPartRecord, buildRecord } from '../builders.ts';
import { NOW, after, cfgOf, failureOf, ofType, snapOf, storyOf, unitOf } from './helpers.ts';

function transient(round: number, patch = {}) {
  return failureOf({ unitId: `TASK-0001:analyze-requirements:${String(round)}`, step: 'analyze-requirements', kind: 'transient', message: 'HTTP 503', system: 'tracker', ...patch });
}

const FAMILY = 'TASK-0001:analyze-requirements';

/** The counters of a story that retried the transient family `retries` times. */
function retried(retries: number) {
  return { refinementRounds: 0, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: retries === 0 ? {} : { [FAMILY]: retries } };
}

function waitSeconds(actions: readonly LeadAction[]): number[] {
  return ofType(actions, 'resolve').map((a) => ((a.choice.waitUntil === undefined ? 0 : Date.parse(a.choice.waitUntil)) - NOW.getTime()) / 1000);
}

test('TC-701 decideLead is pure: the same snapshot gives equal actions', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [failureOf({ kind: 'permanent' })] })], ready: [unitOf()] });
  const cfg = cfgOf();
  assert.deepEqual(decideLead(snap, cfg, NOW), decideLead(snap, cfg, NOW));
});

test('TC-703 a permanent failure blocks with rule LEAD-PERMANENT and the inputs', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [failureOf({ kind: 'permanent' })] })] });
  const [block] = ofType(decideLead(snap, cfgOf(), NOW), 'block');
  assert.equal(block?.rule, 'LEAD-PERMANENT');
  assert.equal(block.inputs.errorKind, 'permanent');
  assert.equal(block.inputs.unit, 'TASK-0001:fix-spec:1');
});

test('TC-704 transient failures wait 10, 20 and 40 seconds', () => {
  const seen: number[] = [];
  for (let round = 1; round <= 3; round += 1) {
    const actions = decideLead(snapOf({ stories: [storyOf({ failures: [transient(round)], counters: retried(round - 1) })] }), cfgOf(), NOW);
    seen.push(...waitSeconds(actions));
  }
  assert.deepEqual(seen, [10, 20, 40]);
});

test('TC-705 retryAfterMs is used as given and not doubled', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [transient(1, { retryAfterMs: 120_000 })] })] });
  assert.deepEqual(waitSeconds(decideLead(snap, cfgOf(), NOW)), [120]);
});

test('TC-729 six transient failures wait 10, 20, 40, 80, 160 and 300 seconds', () => {
  const seen: number[] = [];
  for (let round = 1; round <= 6; round += 1) {
    const actions = decideLead(snapOf({ stories: [storyOf({ failures: [transient(round)], counters: retried(round - 1) })] }), cfgOf(), NOW);
    seen.push(...waitSeconds(actions));
  }
  assert.deepEqual(seen, [10, 20, 40, 80, 160, 300]);
});

test('TC-730 the 11th transient failure of one unit blocks with LEAD-TRANSIENT-LIMIT', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [transient(11)], counters: retried(10) })] });
  assert.equal(ofType(decideLead(snap, cfgOf(), NOW), 'block')[0]?.rule, 'LEAD-TRANSIENT-LIMIT');
});

test('the transient retry limit reads the counter of the record and not the list of decisions', () => {
  const decisions = Array.from({ length: 10 }, (_, i) => ({ time: NOW.toISOString(), unit: `${FAMILY}:${String(i + 1)}`, rule: 'LEAD-TRANSIENT', action: 'wait' as const, reason: 'x', applied: true }));
  const withDecisions = snapOf({ stories: [storyOf({ failures: [transient(11)], decisions })] });
  assert.equal(ofType(decideLead(withDecisions, cfgOf(), NOW), 'block').length, 0, 'old decisions alone do not count');
  assert.equal(ofType(decideLead(withDecisions, cfgOf(), NOW), 'resolve')[0]?.choice.rule, 'LEAD-TRANSIENT');
});

test('TC-706 onError unknown block blocks without the advisor', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [failureOf({ kind: 'unknown' })] })] });
  const actions = decideLead(snap, cfgOf({ teamLead: { onError: { unknown: 'block' } } }), NOW);
  assert.equal(ofType(actions, 'ask').length, 0);
  assert.equal(ofType(actions, 'block').length, 1);
});

test('TC-707 a fix counter at the limit blocks and the advisor writes only the report', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [failureOf()], fixRounds: { story: 3 } })] });
  const [block] = ofType(decideLead(snap, cfgOf(), NOW), 'block');
  assert.equal(block?.rule, 'LEAD-LIMIT');
  assert.equal(block.reportBy, 'advisor');
});

test('an agent failure asks the advisor, and none turns it into a block', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [failureOf({ outcome: 'stalled' })] })] });
  assert.equal(ofType(decideLead(snap, cfgOf(), NOW), 'ask')[0]?.rule, 'LEAD-STALL');
  const none = decideLead(snap, cfgOf({ teamLead: { advisor: 'none' } }), NOW);
  assert.equal(ofType(none, 'block')[0]?.rule, 'LEAD-ASK');
});

test('TC-709 a blocked part does not stop another part or story', () => {
  const snap = snapOf({
    stories: [storyOf({ blockedParts: [1] }), storyOf({ key: 'TASK-0002' })],
    ready: [unitOf({ id: 'TASK-0001-01:implement-part:1', partNumber: 1 }), unitOf({ id: 'TASK-0001-02:implement-part:1', partNumber: 2 }), unitOf({ id: 'TASK-0002:analyze-requirements:1', storyKey: 'TASK-0002' })],
  });
  const actions = decideLead(snap, cfgOf({ limits: { maxParallelRuns: 3, maxParallelParts: 2 } }), NOW);
  assert.deepEqual(ofType(actions, 'start').map((a) => a.unit.id).sort(), ['TASK-0001-02:implement-part:1', 'TASK-0002:analyze-requirements:1']);
});

test('TC-710 an HTTP 429 makes all units of that system wait', () => {
  const failure = failureOf({ kind: 'agent', httpStatus: 429, system: 'claude-code', retryAfterMs: 30_000 });
  const snap = snapOf({ stories: [storyOf({ failures: [failure] }), storyOf({ key: 'TASK-0002' })], ready: [unitOf({ needs: ['claude-code'] }), unitOf({ id: 'TASK-0002:x:1', storyKey: 'TASK-0002', needs: ['claude-code'] }), unitOf({ id: 'TASK-0003:y:1', storyKey: 'TASK-0002', needs: ['other'] })] });
  const actions = decideLead(snap, cfgOf({ limits: { maxParallelRuns: 5 } }), NOW);
  assert.equal(ofType(actions, 'wait').length, 2);
  assert.deepEqual(started(actions), ['TASK-0003:y:1']);
});

test('TC-712 waiting-for-input blocks at once', () => {
  const snap = snapOf({ stories: [storyOf({ failures: [failureOf({ outcome: 'waiting-for-input' })] })] });
  assert.equal(ofType(decideLead(snap, cfgOf(), NOW), 'block')[0]?.rule, 'LEAD-INPUT');
});

test('TC-720 the same fingerprint as the last failure blocks without the advisor', () => {
  const failure = failureOf({ unitId: 'TASK-0001:fix-spec:2', message: 'Gate 3 failed on 12 files' });
  const lastFailure = { unit: 'TASK-0001:fix-spec:1', step: 'fix-spec', kind: 'agent' as const, fingerprint: messageFingerprint('Gate 3 failed on 99 files'), time: NOW.toISOString() };
  const actions = decideLead(snapOf({ stories: [storyOf({ failures: [failure], lastFailure })] }), cfgOf(), NOW);
  assert.equal(ofType(actions, 'ask').length, 0);
  assert.equal(ofType(actions, 'block')[0]?.rule, 'LEAD-SAME-FAILURE');
});

test('TC-721 five advice calls block with LEAD-ADVICE-LIMIT', () => {
  const story = storyOf({ failures: [failureOf()], counters: { refinementRounds: 0, specFixRounds: 0, adviceCalls: 5, restarts: {}, transientRetries: {} } });
  assert.equal(ofType(decideLead(snapOf({ stories: [story] }), cfgOf(), NOW), 'block')[0]?.rule, 'LEAD-ADVICE-LIMIT');
});

test('a saved decision that is not applied is applied again, and a finished wait releases the unit', () => {
  const failure = failureOf({ kind: 'transient' });
  const base = { time: NOW.toISOString(), unit: failure.unitId, rule: 'LEAD-TRANSIENT', action: 'wait' as const, reason: 'x', waitUntil: after(10_000).toISOString() };
  const open = decideLead(snapOf({ stories: [storyOf({ failures: [failure], decisions: [base] })] }), cfgOf(), NOW);
  assert.equal(ofType(open, 'resolve')[0]?.saved, true);
  const waiting = decideLead(snapOf({ stories: [storyOf({ failures: [failure], decisions: [{ ...base, applied: true }] })] }), cfgOf(), NOW);
  assert.equal(waiting.length, 0);
  const due = decideLead(snapOf({ stories: [storyOf({ failures: [failure], decisions: [{ ...base, applied: true }] })] }), cfgOf(), after(11_000));
  assert.equal(ofType(due, 'release').length, 1);
});

function started(actions: readonly LeadAction[]): string[] {
  return ofType(actions, 'start').map((a) => a.unit.id);
}

test('leadStoryOf gives the plan problem of a pending outcome as a failure when the sink is empty', () => {
  const planProblem = { reason: 'class Foo does not exist', missing: ['Foo'] };
  const outcome = { id: 'TASK-0001-01:fix-gate:1', seq: 1, step: 'unit' as const, ok: true as const, promptId: 'fix-gate', partNumber: 1, round: 1, finishedAt: NOW.toISOString(), runDir: 'run', costUsd: 0, result: { summary: 's', changedFiles: [], notes: [], planProblem } };
  const record = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'FIXING' })] });
  const failuresOf = (): unknown[] => leadStoryOf(record, { outcomes: [outcome], pending: [outcome] }).failures;
  // Before the workflow reported the problem, the outcome is not a failure yet.
  assert.deepEqual(failuresOf(), []);
  record.handled.commentIds.push('railhand:TASK-0001:plan-problem-01:TASK-0001-01:fix-gate:1');
  assert.deepEqual(failuresOf(), [{ storyKey: 'TASK-0001', partNumber: 1, unitId: outcome.id, step: 'fix-gate', state: 'FIXING', kind: 'agent', message: planProblem.reason, planProblem, time: NOW.toISOString() }]);
});

test('a unit that becomes ready during a 429 wait waits too, and a unit that waits already is left as it is', () => {
  const failure = transient(1, { httpStatus: 429, system: 'claude-code', retryAfterMs: 3_600_000 });
  const waitUntil = after(3_600_000).toISOString();
  const decision = { time: NOW.toISOString(), unit: failure.unitId, rule: 'LEAD-TRANSIENT', action: 'wait' as const, reason: 'r', waitUntil, applied: true };
  const failed = storyOf({ failures: [failure], decisions: [decision] });
  const other = storyOf({ key: 'TASK-0002', state: 'ANALYZING' });
  const later = unitOf({ id: 'TASK-0002:analyze-requirements:1', storyKey: 'TASK-0002', needs: ['claude-code'] });
  const actions = decideLead(snapOf({ stories: [failed, other], ready: [later] }), cfgOf(), after(60_000));
  assert.deepEqual(ofType(actions, 'wait').map((action) => [action.unit, action.until]), [[later.id, waitUntil]]);
  assert.deepEqual(ofType(actions, 'start'), []);
  const saved = storyOf({ key: 'TASK-0002', state: 'ANALYZING', due: [{ unit: later.id, time: waitUntil }] });
  assert.deepEqual(ofType(decideLead(snapOf({ stories: [failed, saved], ready: [later] }), cfgOf(), after(120_000)), 'wait'), []);
});

test('TC-742 a failed plugin review check gives no Team Lead action', () => {
  const finishedAt = NOW.toISOString();
  const planned = [{ id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' as const }, { id: 'acme-review', promptId: 'acme-review', origin: 'plugin' as const }];
  const gates = { id: 'TASK-0001:review-gates:1', seq: 1, step: 'review-gates' as const, ok: true as const, promptId: 'review-gates', round: 1, finishedAt, results: [], planned };
  const failed = (promptId: string) => ({ id: `TASK-0001:${promptId}:1`, seq: 2, step: 'unit' as const, ok: false as const, promptId, round: 1, finishedAt, failure: failureOf({ unitId: `TASK-0001:${promptId}:1`, step: promptId, state: 'REVIEWING' }) });
  const record = buildRecord('REVIEWING');
  const failuresOf = (promptId: string): string[] => leadStoryOf(record, { outcomes: [gates, failed(promptId)], pending: [gates, failed(promptId)], extraFailures: [failed(promptId).failure] }).failures.map((failure) => failure.step);
  assert.deepEqual(failuresOf('acme-review'), []);
  assert.deepEqual(failuresOf('review-code-spec'), ['review-code-spec']);
});
