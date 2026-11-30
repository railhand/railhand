import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../../src/workflow/decide.ts';
import { KEY, buildCfg, buildObs, buildRecord, knowledgeDone, question, readyRecord, review, stepFailed, unitDone } from '../builders.ts';
import { NOW, find, kinds, must } from './helpers.ts';

const cfg = buildCfg();

function askedRecord(round: number, from: 'ANALYZING' | 'SPEC_DRAFTING', ids: string[]) {
  return readyRecord('NEEDS_REFINEMENT', { stateBefore: from, handled: { commentIds: [`railhand:${KEY}:knowledge-ready`, ...ids], fileHashes: {} }, counters: { refinementRounds: round, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} } });
}

test('TC-308 three questions give one round, a notification and NEEDS_REFINEMENT', () => {
  const outcome = unitDone('analyze-requirements', review({ questions: [question('Q-1'), question('Q-2'), question('Q-3')] }));
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['post-questions', 'schedule', 'notify', 'set-state']);
  const post = must(actions, 'post-questions');
  assert.equal(post.round.questions.length, 3);
  assert.equal(post.round.round, 1);
  assert.equal(post.round.marker, `railhand:${KEY}:round-1`);
  assert.equal(post.roundKind, 'questions');
  assert.deepEqual(post.round.mentions?.map((user) => user.id), ['rep', 'asg']);
  const notify = must(actions, 'notify');
  assert.equal(notify.notification.kind, 'questions');
  assert.deepEqual(notify.notification.recipients.map((user) => user.id), ['rep', 'asg']);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'NEEDS_REFINEMENT');
  assert.equal(state.stateBefore, 'ANALYZING');
  assert.deepEqual(state.handle, [outcome.id, `railhand:${KEY}:round-1`]);
  assert.equal(find(actions, 'schedule')?.time, '2026-10-30T10:00:00.000Z');
});

test('TC-308 the owner is the recipient when the tracker knows no reporter and no assignee', () => {
  const issue = { text: 'x', isFinal: false, type: 'Story' };
  const obs = buildObs({ outcomes: [unitDone('analyze-requirements', review({ questions: [question('Q-1')] }))], issue });
  const notify = must(decide(readyRecord('ANALYZING', { owner: 'jdoe' }), obs, cfg, NOW), 'notify');
  assert.deepEqual(notify.notification.recipients, [{ id: 'jdoe', name: 'jdoe' }]);
});

test('TC-309 an answered round writes the next DEC number and returns to the asking state', () => {
  const record = askedRecord(2, 'SPEC_DRAFTING', [`railhand:${KEY}:round-1`, `railhand:${KEY}:round-1:answered`, `railhand:${KEY}:round-2`]);
  const obs = buildObs({
    signals: [{ kind: 'answered' }],
    answers: { round: 2, answers: [{ questionId: 'Q-1', text: 'Use EUR, with two decimals' }] },
    roundQuestions: [question('Q-1', 'Which currency?')],
    decisionsText: '## DEC-001\nx\n## DEC-002\ny\n## DEC-003\nz\n',
  });
  const actions = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(actions), ['record-decisions', 'set-state']);
  const decisions = must(actions, 'record-decisions');
  assert.deepEqual(decisions.entries, [{ id: 'DEC-004', questionId: 'Q-1', question: 'Which currency?', context: 'Context', options: ['A (recommended): yes', 'B: no', 'C: other, please describe'], answer: 'Use EUR, with two decimals' }]);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'SPEC_DRAFTING');
  assert.equal(state.stateBefore, undefined);
  assert.deepEqual(state.handle, [`railhand:${KEY}:round-2:answered`]);
});

test('TC-351 an answer that is a letter is written with the text of the option', () => {
  const record = askedRecord(1, 'ANALYZING', [`railhand:${KEY}:round-1`]);
  const obs = buildObs({
    signals: [{ kind: 'answered' }],
    answers: { round: 1, answers: [{ questionId: 'Q-1', text: 'B' }] },
    roundQuestions: [question('Q-1', 'Which currency?')],
  });
  const entry = must(decide(record, obs, cfg, NOW), 'record-decisions').entries[0];
  assert.equal(entry?.answer, 'B');
  assert.equal(entry.chosen, 'no');
});

test('TC-309 without the answered signal or without the answers the story waits', () => {
  const record = askedRecord(1, 'ANALYZING', [`railhand:${KEY}:round-1`]);
  const answers = { round: 1, answers: [{ questionId: 'Q-1', text: 'EUR' }] };
  assert.deepEqual(decide(record, buildObs({ answers }), cfg, NOW), []);
  assert.deepEqual(decide(record, buildObs({ signals: [{ kind: 'answered' }] }), cfg, NOW), []);
  assert.deepEqual(decide(buildRecord('NEEDS_REFINEMENT'), buildObs({ signals: [{ kind: 'answered' }], answers }), cfg, NOW), []);
});

test('TC-310 new questions after the last allowed round block the story', () => {
  const record = readyRecord('ANALYZING', { counters: { refinementRounds: 5, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const outcome = unitDone('analyze-requirements', review({ questions: [question('Q-9')] }));
  const actions = decide(record, buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.equal(find(actions, 'post-questions'), undefined);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'BLOCKED');
  assert.equal(state.stateBefore, 'ANALYZING');
  assert.equal(find(actions, 'notify')?.notification.kind, 'blocked');
});

test('TC-311 the reminder is due after two working days, one reminder per round', () => {
  const friday = new Date('2026-10-30T10:00:00.000Z');
  const outcome = unitDone('analyze-requirements', review({ questions: [question('Q-1')] }));
  const posted = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, friday);
  const due = must(posted, 'schedule');
  assert.equal(due.unit, `${KEY}:reminder:1`);
  assert.equal(due.time, '2026-11-03T10:00:00.000Z');
  const record = askedRecord(1, 'ANALYZING', [`railhand:${KEY}:round-1`]);
  record.due = [{ unit: `${KEY}:reminder:1`, time: '2026-11-03T10:00:00.000Z' }];
  const late = decide(record, buildObs(), cfg, new Date('2026-11-03T10:01:00.000Z'));
  assert.deepEqual(kinds(late), ['notify']);
  assert.equal(find(late, 'notify')?.notification.kind, 'reminder');
  assert.equal(find(late, 'notify')?.idempotencyKey, `railhand:${KEY}:reminder-1`);
  assert.deepEqual(decide(record, buildObs(), cfg, new Date('2026-11-03T09:59:00.000Z')), []);
  record.handled.commentIds.push(`railhand:${KEY}:reminder-1`);
  assert.deepEqual(decide(record, buildObs(), cfg, new Date('2026-11-04T10:00:00.000Z')), []);
});

test('TC-342 Gate 0 fails with a note and no questions: one round from the note, then BLOCKED without a note', () => {
  const failed = review({ dorChecks: [{ id: 'target', passed: false, note: 'no target repository' }] });
  const asked = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [unitDone('analyze-requirements', failed)] }), cfg, NOW);
  const post = must(asked, 'post-questions');
  assert.equal(post.round.questions.length, 1);
  assert.equal(post.round.questions[0]?.title, 'no target repository');
  const silent = review({ dorChecks: [{ id: 'target', passed: false, note: '' }] });
  const blocked = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [unitDone('analyze-requirements', silent)] }), cfg, NOW);
  assert.equal(find(blocked, 'set-state')?.to, 'BLOCKED');
  assert.equal(find(blocked, 'post-questions'), undefined);
});

test('TC-345 needs-approval posts an approval round and the story waits in NEEDS_REFINEMENT', () => {
  const approval = { round: 7, marker: 'ignored', questions: [question('APPROVE-1', 'Approve the commands')] };
  const outcome = knowledgeDone({ status: 'needs-approval', round: approval });
  const actions = decide(buildRecord('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.deepEqual(kinds(actions), ['post-questions', 'schedule', 'notify', 'set-state']);
  const post = must(actions, 'post-questions');
  assert.equal(post.roundKind, 'approval');
  assert.equal(post.round.marker, `railhand:${KEY}:approval-1`);
  assert.equal(post.round.round, 1);
  assert.equal(find(actions, 'set-state')?.to, 'NEEDS_REFINEMENT');
});

test('TC-345 the answer "approve" runs the knowledge step again and writes no decision', () => {
  const record = buildRecord('NEEDS_REFINEMENT', { stateBefore: 'ANALYZING', handled: { commentIds: [`railhand:${KEY}:approval-1`], fileHashes: {} } });
  const obs = buildObs({ signals: [{ kind: 'answered' }], answers: { round: 1, answers: [{ questionId: 'APPROVE-1', text: 'approve' }] }, rounds: { knowledge: 1 } });
  const actions = decide(record, obs, cfg, NOW);
  assert.deepEqual(kinds(actions), ['prepare-knowledge', 'set-state']);
  assert.deepEqual(find(actions, 'prepare-knowledge')?.answers, obs.answers);
  assert.equal(find(actions, 'prepare-knowledge')?.round, 2);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'ANALYZING');
  assert.deepEqual(state.handle, [`railhand:${KEY}:approval-1:answered`]);
});

test('TC-345 knowledge that is blocked blocks the story and a failed knowledge step waits', () => {
  const blocked = decide(buildRecord('ANALYZING'), buildObs({ outcomes: [knowledgeDone({ status: 'blocked', reason: 'tool java is missing' })] }), cfg, NOW);
  assert.equal(find(blocked, 'set-state')?.to, 'BLOCKED');
  assert.match(find(blocked, 'notify')?.notification.report ?? '', /tool java is missing/);
  const failed = decide(buildRecord('ANALYZING'), buildObs({ outcomes: [stepFailed('knowledge', 1, 'knowledge')] }), cfg, NOW);
  assert.deepEqual(failed, []);
});
