import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Action } from '../../src/workflow/actions.ts';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg, buildObs, buildSpec, gate1, gatesDone, question, readyRecord, review, unitDone } from '../builders.ts';
import { findAll, kinds, must, NOW } from './helpers.ts';
import { check, KEY, obsWith, part, partGates, partRebase, partUnit, pullRequest, report, storyWith, task, thread } from './parts-helpers.ts';

const cfg = buildCfg();
const counters = (patch: Partial<Record<'gateRounds' | 'ciRounds' | 'botRounds' | 'rebaseRounds', number>>) => ({ gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0, ...patch });
const HOST = { botReviewer: 'none' as const, reviewers: [], reviewerTeams: [] };
const botReview = { id: 'r1', author: 'copilot', submittedAt: '2026-10-28T09:10:00Z', state: 'COMMENTED', body: '' };

/** A part with a pull request whose required check failed. */
function ciBlock(): Action[] {
  const record = storyWith('IMPLEMENTING', [part(1, 'PR_REVIEW', { counters: counters({ ciRounds: 3 }) })]);
  const facts = { number: 1, pr: pullRequest(), requiredChecks: ['build'], checks: [check('build', 'failure')], host: HOST };
  return decide(record, obsWith({ 1: facts }), cfg, NOW);
}

/** The four loops of a part, each at its limit of 3 rounds. */
function partBlocks(): Record<string, Action[]> {
  const bad = { plan: 'p', tasks: [task('T1', { requirementIds: [], testCaseIds: [] })] };
  const plan = storyWith('PLANNING', [part(1, 'PLANNING', { counters: counters({ gateRounds: 3 }) })]);
  const gates = storyWith('IMPLEMENTING', [part(1, 'GATES', { counters: counters({ gateRounds: 3 }) })]);
  const rebase = storyWith('IMPLEMENTING', [part(1, 'REBASING', { stateBefore: 'PR_REVIEW', counters: counters({ rebaseRounds: 3 }) })]);
  return {
    plan: decide(plan, obsWith({}, { outcomes: [partUnit(1, 'write-plan', bad)], rounds: { 'write-plan@1': 1 } }), cfg, NOW),
    gates: decide(gates, obsWith({}, { outcomes: [partGates(1, 'fix', [report(3, 'FAILED')], 4)] }), cfg, NOW),
    ci: ciBlock(),
    rebase: decide(rebase, obsWith({}, { outcomes: [partRebase(1, ['src/a.kt'])] }), cfg, NOW),
  };
}

/** Checks the tracker message and the record of a block at a round limit, and returns the record. */
function limitOf(actions: readonly Action[], label: string): Extract<Action, { kind: 'record-limit' }> {
  assert.equal(findAll(actions, 'post-message').length, 1, `${label}: one tracker message`);
  assert.equal(findAll(actions, 'record-limit').length, 1, `${label}: one failure record`);
  const message = must(actions, 'post-message');
  assert.equal(message.message.body, must(actions, 'notify').notification.report, `${label}: the message has the report`);
  assert.equal(message.issueKey, undefined, `${label}: the message goes to the story`);
  assert.ok(message.message.mentions !== undefined && message.message.mentions.length > 0, label);
  return must(actions, 'record-limit');
}

test('TC-753 a part loop at its round limit posts one tracker message and gives one limit record (AC-702.12, AC-702.13)', () => {
  for (const [loop, actions] of Object.entries(partBlocks())) {
    const record = limitOf(actions, loop);
    assert.deepEqual([record.partNumber, record.rounds, record.limit], [1, 3, 3], loop);
    assert.match(record.reason, /rounds/, loop);
    assert.equal(record.report, must(actions, 'notify').notification.report, loop);
    assert.equal(record.partKey, 1, `${loop}: a failed write stops only the part`);
    assert.equal(must(actions, 'set-part-state').to, 'BLOCKED', loop);
    // The record is written first, so a tracker that is down cannot lose it.
    assert.ok(kinds(actions).indexOf('record-limit') < kinds(actions).indexOf('post-message'), loop);
  }
});

test('TC-753 a block of a part with another reason than a round limit gives no limit record (AC-702.13)', () => {
  const closed = storyWith('IMPLEMENTING', [part(1, 'PR_REVIEW')]);
  const facts = { number: 1, pr: pullRequest({ state: 'closed', merged: false }) };
  const needsHuman = storyWith('IMPLEMENTING', [part(1, 'PR_REVIEW', { counters: counters({ botRounds: 3 }) })]);
  const blocks = {
    closed: decide(closed, obsWith({ 1: facts }), cfg, NOW),
    // The bot loop at its limit does not block. A comment that needs a person does (AC-313.4, AC-313.7).
    person: decide(needsHuman, obsWith({ 1: { number: 1, pr: pullRequest(), host: { ...HOST, botReviewer: 'copilot' as const }, botReview, threads: [thread('bot-1', 'Bot')], delivery: { botRequestedFor: pullRequest().headSha, needsHumanThreads: ['src/a.kt:3'] } } }), cfg, NOW),
  };
  for (const [label, actions] of Object.entries(blocks)) {
    assert.equal(must(actions, 'set-part-state').to, 'BLOCKED', label);
    assert.deepEqual(findAll(actions, 'record-limit'), [], label);
  }
});

test('TC-754 the Gate 1 loop and the question rounds at their limit post a tracker message and give a limit record (AC-702.12, AC-702.13)', () => {
  const spec = buildSpec();
  const drafting = readyRecord('SPEC_DRAFTING', { counters: { refinementRounds: 0, specFixRounds: 3, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const gateLoop = decide(drafting, buildObs({ outcomes: [unitDone('fix-spec', spec), gatesDone([gate1('FAILED', [])])] }), cfg, NOW);
  const asking = readyRecord('ANALYZING', { counters: { refinementRounds: 5, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} } });
  const questions = decide(asking, buildObs({ outcomes: [unitDone('analyze-requirements', review({ questions: [question('Q-9')] }))] }), cfg, NOW);

  const gate = limitOf(gateLoop, 'gate 1');
  assert.deepEqual([gate.partNumber, gate.rounds, gate.limit, gate.storyKey], [undefined, 3, 3, KEY]);
  const asked = limitOf(questions, 'questions');
  assert.deepEqual([asked.partNumber, asked.rounds, asked.limit], [undefined, 5, 5]);
  assert.equal(must(questions, 'set-state').to, 'BLOCKED');
});
