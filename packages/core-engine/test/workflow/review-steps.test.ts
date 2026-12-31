import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Finding } from '@railhand/core-api';
import { decide } from '../../src/workflow/decide.ts';
import type { Observation, Outcome, ReviewGatesDone, ReviewPostedDone, ReviewReadDone } from '../../src/workflow/types.ts';
import { KEY, buildCfg, buildObs, buildRecord, knowledgeDone, readyRecord, review, stepFailed, unitDone } from '../builders.ts';
import { NOW, find, kinds, must } from './helpers.ts';

const cfg = buildCfg();
const URL = 'https://github.yourcompany.example/o/r/pull/1';
const BASE = { finishedAt: '2026-10-28T10:00:00.000Z' };
let seq = 100;

function readDone(patch: Partial<ReviewReadDone> = {}): ReviewReadDone {
  seq += 1;
  return { ...BASE, seq, id: `${KEY}:review-read:1`, step: 'review-read', ok: true, promptId: 'review-read', round: 1, headSha: 'abc', noIssue: false, ...patch };
}

function gatesDone(planned: ReviewGatesDone['planned'] = [{ id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' }, { id: 'review-code-standards', promptId: 'review-code-standards', origin: 'core' }], findings: Finding[] = []): ReviewGatesDone {
  seq += 1;
  const report = { gate: 5 as const, status: 'PASSED' as const, command: '', durationMs: 1, excerpt: '', reason: 'ok', findings };
  return { ...BASE, seq, id: `${KEY}:review-gates:1`, step: 'review-gates', ok: true, promptId: 'review-gates', round: 1, results: [report], planned };
}

function postedDone(patch: Partial<ReviewPostedDone> = {}): ReviewPostedDone {
  seq += 1;
  return { ...BASE, seq, id: `${KEY}:review-posted:1`, step: 'review-posted', ok: true, promptId: 'review-posted', round: 1, counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 }, skippedPosted: 0, ...patch };
}

const FINDING: Finding = { id: 'F-1', severity: 'HIGH', ruleId: 'R-1', location: { path: 'a.kt', line: 3 }, quote: 'q', text: 't', fix: 'f' };

/** The analysis of the review request: it runs after the knowledge step and before the diff checks (AC-320.3). */
function analysed(): Outcome {
  return unitDone('analyze-requirements', review());
}

function reviewing(outcomes: Outcome[], rounds: Record<string, number> = {}, patch: Partial<Observation> = {}): ReturnType<typeof decide> {
  const record = readyRecord('REVIEWING', { kind: 'review', pullRequestUrl: URL });
  return decide(record, buildObs({ outcomes, rounds, ...patch }), cfg, NOW);
}

test('TC-306 a result with kind review and a URL that is not in the story text asks a question and starts no review flow', () => {
  const outcome = unitDone('analyze-requirements', review({ kind: 'review', pullRequestUrl: URL }));
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome] }), cfg, NOW);
  assert.ok(find(actions, 'post-questions'));
  assert.equal(find(actions, 'review-read'), undefined);
});

test('TC-338 a review request goes to REVIEWING and then reads the pull request first', () => {
  const outcome = unitDone('analyze-requirements', review({ kind: 'review', pullRequestUrl: URL }));
  const text = `Please review ${URL}`;
  const actions = decide(readyRecord('ANALYZING'), buildObs({ outcomes: [outcome], issue: { text, isFinal: false, type: 'Review' } }), cfg, NOW);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'REVIEWING');
  assert.equal(state.patch?.kind, 'review');
  assert.equal(must(reviewing([]), 'review-read').round, 1);
  assert.equal(must(reviewing([], { 'review-read': 2 }), 'review-read').round, 3);
});

test('TC-338 the steps follow in order: knowledge, diff checks, two reviews, then the posted review. No gate with a build command is asked', () => {
  const record = buildRecord('REVIEWING', { kind: 'review', pullRequestUrl: URL });
  const run = (outcomes: Outcome[], rounds: Record<string, number> = {}): string[] => kinds(decide(record, buildObs({ outcomes, rounds }), cfg, NOW));
  assert.deepEqual(run([readDone()]), ['prepare-knowledge']);
  const ready = knowledgeDone({ status: 'ready', versions: { 'profile.md': 'T1' } });
  assert.deepEqual(run([readDone(), ready]), ['update-record', 'run-unit']);
  assert.equal(must(decide(record, buildObs({ outcomes: [readDone(), ready] }), cfg, NOW), 'run-unit').promptId, 'analyze-requirements');
  assert.deepEqual(run([readDone(), ready, analysed()]), ['update-record', 'write-requirements', 'review-gates']);
  const afterGate = readyRecord('REVIEWING', { kind: 'review', pullRequestUrl: URL });
  const step = (outcomes: Outcome[]) => decide(afterGate, buildObs({ outcomes }), cfg, NOW);
  const first = must(step([readDone(), analysed(), gatesDone()]), 'run-unit');
  assert.equal(first.promptId, 'review-code-spec');
  assert.equal(first.variables?.reviewTarget, 'pull-request');
  const second = must(step([readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [], summary: '' })]), 'run-unit');
  assert.equal(second.promptId, 'review-code-standards');
  const all = [readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [FINDING], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' })];
  const create = must(step(all), 'create-review');
  assert.deepEqual(create.findings, [FINDING]);
  assert.equal(create.minSeverity, 'MEDIUM');
  assert.equal(create.maxComments, 20);
  const everyKind = [...step([readDone(), analysed(), gatesDone()]), ...step(all)].map((action) => action.kind);
  assert.ok(!everyKind.includes('run-gates') && !everyKind.includes('run-code-gates'));
});

test('TC-338 a plugin review check that applies runs after the two fixed reviews, and its findings go to the review', () => {
  const planned = [
    { id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' as const },
    { id: 'review-code-standards', promptId: 'review-code-standards', origin: 'core' as const },
    { id: 'kt-check', promptId: 'review-kotlin', origin: 'plugin' as const },
  ];
  const done = [readDone(), analysed(), gatesDone(planned), unitDone('review-code-spec', { findings: [], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' })];
  const next = must(reviewing(done), 'run-unit');
  assert.equal(next.promptId, 'review-kotlin');
  assert.equal(next.ref, 'kt-check');
  const plugin = unitDone('review-kotlin', { findings: [FINDING, { nope: true }], summary: '' });
  assert.deepEqual(must(reviewing([...done, plugin]), 'create-review').findings, [FINDING]);
});

test('TC-620 a failed plugin review check does not block the review, and adds the finding REVIEW-CHECK-NOT-RUN', () => {
  const planned = [
    { id: 'review-code-spec', promptId: 'review-code-spec', origin: 'core' as const },
    { id: 'review-code-standards', promptId: 'review-code-standards', origin: 'core' as const },
    { id: 'kt-check', promptId: 'review-kotlin', origin: 'plugin' as const },
  ];
  const core = [unitDone('review-code-spec', { findings: [FINDING], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' })];
  const done = [readDone(), analysed(), gatesDone(planned), ...core, stepFailed('review-kotlin')];
  const findings = must(reviewing(done), 'create-review').findings;
  assert.deepEqual(findings[0], FINDING);
  assert.equal(findings.length, 2);
  assert.deepEqual([findings[1]?.ruleId, findings[1]?.severity, findings[1]?.quote], ['REVIEW-CHECK-NOT-RUN', 'MEDIUM', 'kt-check']);
  assert.match(findings[1]?.text ?? '', /kt-check did not run: The agent stalled/);
  // A failed core review still waits for the Team Lead.
  assert.deepEqual(reviewing([readDone(), analysed(), gatesDone(planned), stepFailed('review-code-spec')]), []);
});

test('TC-338 a failed review run waits for the Team Lead, and a failed or missing step gives no new action', () => {
  const done = [readDone(), analysed(), gatesDone(), stepFailed('review-code-spec')];
  assert.deepEqual(reviewing(done), []);
  const record = buildRecord('REVIEWING', { kind: 'review', pullRequestUrl: URL });
  const blocked = decide(record, buildObs({ outcomes: [readDone(), knowledgeDone({ status: 'blocked', reason: 'no profile' })] }), cfg, NOW);
  assert.deepEqual(kinds(blocked), ['notify', 'set-state']);
  assert.equal(must(blocked, 'set-state').to, 'BLOCKED');
});

test('TC-337 a closed or merged pull request stops with a message and sets REVIEWED', () => {
  const stopped = readDone({ stopped: 'The pull request is merged, so there is nothing to review.' });
  const actions = reviewing([stopped]);
  assert.deepEqual(kinds(actions), ['post-message', 'notify', 'set-state']);
  assert.match(must(actions, 'post-message').message.body, /merged/);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'REVIEWED');
  assert.deepEqual(state.handle, [stopped.id]);
});

test('TC-340 the message has the counts and the link, then the story is REVIEWED', () => {
  const posted = postedDone({ url: 'https://github.yourcompany.example/o/r/pull/1#review-1', counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 0 } });
  const done = [readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' }), posted];
  const actions = reviewing(done);
  assert.deepEqual(kinds(actions), ['post-message', 'notify', 'set-state']);
  assert.match(must(actions, 'post-message').message.body, /1 HIGH, 2 MEDIUM.*pull\/1#review-1/);
  const state = must(actions, 'set-state');
  assert.equal(state.to, 'REVIEWED');
  assert.ok(state.handle?.includes(posted.id));
  assert.equal(must(actions, 'notify').notification.kind, 'story-ready');
});

test('TC-340 with no finding the message says that no problems were found', () => {
  const done = [readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' }), postedDone()];
  assert.match(must(reviewing(done), 'post-message').message.body, /^No problems found\.$/);
  const later = [...done.slice(0, 5), postedDone({ skippedPosted: 2 })];
  assert.match(must(reviewing(later), 'post-message').message.body, /No new problems found\. 2 earlier findings/);
});

test('TC-340 the signal resume of a REVIEWED story starts a new review, and without a signal nothing happens', () => {
  const record = buildRecord('REVIEWED', { kind: 'review', pullRequestUrl: URL });
  assert.deepEqual(decide(record, buildObs(), cfg, NOW), []);
  const actions = decide(record, buildObs({ signals: [{ kind: 'resume', at: '2026-10-28T10:00:00.000Z' }] }), cfg, NOW);
  assert.equal(must(actions, 'set-state').to, 'ANALYZING');
});

test('TC-340 the notice of a finished review has the link of the review as its place', () => {
  const posted = postedDone({ url: 'https://github.yourcompany.example/o/r/pull/1#review-1', counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 0, LOW: 0 } });
  const done = [readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' }), posted];
  const notice = must(reviewing(done), 'notify').notification;
  assert.equal(notice.where, 'https://github.yourcompany.example/o/r/pull/1#review-1');
  assert.equal(notice.whereRef, undefined);
});

test('TC-340 the notice of a finished review goes to the owner only, not to the reporter and the assignee', () => {
  const done = [readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' }), postedDone()];
  const record = readyRecord('REVIEWING', { kind: 'review', pullRequestUrl: URL, owner: 'jdoe' });
  const notice = must(decide(record, buildObs({ outcomes: done }), cfg, NOW), 'notify').notification;
  assert.deepEqual(notice.recipients, [{ id: 'jdoe', name: 'jdoe' }]);
});

test('TC-340 the notice has the link of the pull request when no review was posted', () => {
  const none = [readDone(), analysed(), gatesDone(), unitDone('review-code-spec', { findings: [], summary: '' }), unitDone('review-code-standards', { findings: [], summary: '' }), postedDone()];
  assert.equal(must(reviewing(none), 'notify').notification.where, URL);
  const stopped = [readDone({ stopped: 'The pull request is merged, so there is nothing to review.' })];
  assert.equal(must(reviewing(stopped), 'notify').notification.where, URL);
});
