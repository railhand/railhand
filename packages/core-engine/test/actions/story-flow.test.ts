import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { buildSpec, gate1, question, review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';

const KEY = 'TASK-0001';
const FINDING = { id: 'F-1', severity: 'HIGH' as const, ruleId: 'SPEC-1', quote: 'fast', text: 'Vague word', fix: 'Use a number' };

/** Runs ticks until the story is in the state and nothing more happens, at most `max` ticks. */
async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 12): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    const { actions } = await h.tick(KEY);
    if (actions.length === 0) break;
  }
  return h.record(KEY);
}

async function text(h: Harness, ...path: string[]): Promise<string> {
  return readFile(join(h.paths.storyDir(KEY), ...path), 'utf8');
}

test('TC-308 TC-309 questions go to the tracker, the answers become decisions and the story goes on', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review({ questions: [question('Q-1', 'Which currency?')] }), review());
  await h.start(featureStart());
  const waiting = await until(h, (record) => record.state === 'NEEDS_REFINEMENT');
  assert.equal(waiting.counters.refinementRounds, 1);
  assert.equal(waiting.stateBefore, 'ANALYZING');
  assert.deepEqual(waiting.handled.commentIds.filter((id) => id.includes(':round-')), [`railhand:${KEY}:round-1`]);
  assert.equal(h.tracker.questionRounds(KEY).length, 1);
  assert.equal(h.notifier.ofKind('questions').length, 1);
  assert.equal(waiting.due.length, 1);
  assert.equal(waiting.history.at(-1)?.to, 'NEEDS_REFINEMENT');
  assert.equal((await h.tick(KEY)).actions.length, 0);
  h.tracker.setAnswers(KEY, { round: 1, answers: [{ questionId: 'Q-1', text: 'Use EUR, two decimals' }] });
  h.tracker.pushSignal(KEY, { kind: 'answered' });
  const back = await until(h, (record) => record.state === 'ANALYZING');
  assert.equal(back.stateBefore, undefined);
  assert.deepEqual(back.due, []);
  const decisions = await text(h, 'decisions.md');
  assert.match(decisions, /## DEC-001\nQuestion Q-1: Which currency\?\nContext: Context\nOptions:\n- A \(recommended\): yes\n- B: no\n- C: other, please describe\nAnswer: Use EUR, two decimals\n/);
  h.tracker.clearSignals(KEY);
  const next = await until(h, (record) => record.state === 'SPEC_DRAFTING');
  assert.equal(next.state, 'SPEC_DRAFTING');
  assert.equal(h.units.inputs.at(-1)?.round, 2);
  assert.match(await text(h, 'requirements.md'), /REQ-001/);
  assert.equal(next.counters.refinementRounds, 1);
});

test('TC-345 an approval round does not count and its answer is not a decision', async (t) => {
  const h = await makeHarness(t);
  const round = { round: 9, marker: 'x', questions: [question('APPROVE-1', 'Approve the commands')] };
  h.knowledge.queuePrepare({ status: 'needs-approval', round }, { status: 'ready', versions: { 'profile.md': 'T1' } });
  h.units.queue('analyze-requirements', review());
  await h.start(featureStart());
  const waiting = await until(h, (record) => record.state === 'NEEDS_REFINEMENT');
  assert.equal(waiting.counters.refinementRounds, 0);
  assert.ok(waiting.handled.commentIds.includes(`railhand:${KEY}:approval-1`));
  assert.ok(!waiting.handled.commentIds.some((id) => id.includes(':round-')));
  assert.equal(h.tracker.questionRounds(KEY)[0]?.marker, `railhand:${KEY}:approval-1`);
  h.tracker.setAnswers(KEY, { round: 1, answers: [{ questionId: 'APPROVE-1', text: 'approve' }] });
  h.tracker.pushSignal(KEY, { kind: 'answered' });
  const after = await until(h, (record) => record.state === 'SPEC_DRAFTING');
  assert.equal(after.state, 'SPEC_DRAFTING');
  assert.deepEqual(h.knowledge.calls.of('answer')[0]?.args.slice(2), [{ round: 1, answers: [{ questionId: 'APPROVE-1', text: 'approve' }] }, { id: 'jdoe', name: 'jdoe' }]);
  assert.equal(h.knowledge.calls.of('prepare').length, 2);
  assert.equal(after.counters.refinementRounds, 0);
  assert.deepEqual(after.knowledgeVersions, { 'profile.md': 'T1' });
  await assert.rejects(text(h, 'decisions.md'), { code: 'ENOENT' });
});

test('TC-345 an invalid approval answer or blocked knowledge blocks the story', async (t) => {
  const h = await makeHarness(t);
  h.knowledge.queuePrepare({ status: 'needs-approval', round: { round: 1, marker: 'x', questions: [question('A')] } });
  h.knowledge.queueAnswer({ status: 'invalid', reason: 'The command line is not valid' });
  await h.start(featureStart());
  await until(h, (record) => record.state === 'NEEDS_REFINEMENT');
  h.tracker.setAnswers(KEY, { round: 1, answers: [{ questionId: 'A', text: 'change: oops' }] });
  h.tracker.pushSignal(KEY, { kind: 'answered' });
  const blocked = await until(h, (record) => record.state === 'BLOCKED');
  assert.equal(blocked.state, 'BLOCKED');
  assert.equal(h.notifier.ofKind('blocked').length, 1);
  assert.match(h.notifier.ofKind('blocked')[0]?.report ?? '', /not valid/);
});

test('TC-312 TC-313 the spec goes through Gate 1, the review loop and the approval', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  h.units.queue('write-spec', buildSpec());
  h.units.queue('fix-spec', buildSpec({ index: '# Spec fixed\n' }), buildSpec({ index: '# Spec changed by a person\n' }));
  h.gates.queue([gate1('FAILED', [FINDING])], [gate1('PASSED')], [gate1('PASSED')]);
  await h.start(featureStart());
  const review1 = await until(h, (record) => record.state === 'SPEC_REVIEW', 20);
  assert.equal(review1.state, 'SPEC_REVIEW');
  assert.equal(review1.counters.specFixRounds, 0);
  assert.equal(h.gates.requests.length, 2);
  assert.deepEqual(h.gates.requests.map((request) => request.round), [1, 2]);
  assert.deepEqual(h.gates.requests[0]?.sections, h.cfg.gates.spec.sections.feature);
  assert.equal(h.units.inputs.filter((input) => input.promptId === 'fix-spec').length, 1);
  assert.match(h.units.inputs.find((input) => input.promptId === 'fix-spec')?.variables.findings ?? '', /SPEC-1/);
  assert.equal(h.docs.published(KEY)?.index, '# Spec fixed\n');
  assert.equal(h.notifier.ofKind('spec-review').length, 1);
  assert.match(await text(h, 'spec', 'index.md'), /Spec fixed/);
  assert.match(await text(h, 'spec', '01-add-endpoint.md'), /Part 1/);
  assert.equal((await text(h, 'spec', 'spec.json')).includes('"add-docs"'), true);
  assert.match(await text(h, 'spec', 'links.json'), /fake-docs/);
  h.docs.setReview(KEY, 'pending', [{ id: 'c1', text: 'only a comment' }]);
  assert.equal((await h.tick(KEY)).actions.length, 0);
  h.docs.setReview(KEY, 'changes-requested', [{ id: 'c2', file: '01-add-endpoint.md', text: 'Name the status code' }]);
  await until(h, () => h.docs.calls.of('startNewReview').length === 1, 10);
  assert.match(h.units.inputs.filter((input) => input.promptId === 'fix-spec')[1]?.variables.findings ?? '', /Name the status code/);
  assert.equal(h.docs.published(KEY)?.index, '# Spec changed by a person\n');
  assert.equal(h.docs.calls.of('startNewReview').length, 1);
  assert.equal(h.notifier.ofKind('spec-review').length, 2);
  assert.equal((await h.record(KEY)).state, 'SPEC_REVIEW');
  h.docs.setReview(KEY, 'approved');
  const planned = await until(h, (record) => record.state === 'PLANNING', 4);
  assert.equal(planned.state, 'PLANNING');
  assert.deepEqual(planned.parts.map((part) => [part.number, part.state, part.subTaskKey, part.dependsOn]), [[1, 'PLANNING', `${KEY}-01`, []], [2, 'PLANNING', `${KEY}-02`, [1]]]);
  assert.deepEqual(h.tracker.subTaskKeys(KEY), [`${KEY}-01`, `${KEY}-02`]);
  assert.equal(h.tracker.calls.of('upsertSubTask')[0]?.args[1] && (h.tracker.calls.of('upsertSubTask')[0]?.args[1] as { title: string }).title, '[AI] 01 Add endpoint');
  assert.equal(planned.parts[0]?.specHash.length, 64);
});

test('TC-312 Gate 1 that keeps failing blocks the story after maxFixRounds fix rounds', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  h.units.queue('write-spec', buildSpec());
  h.units.queue('fix-spec', buildSpec(), buildSpec(), buildSpec());
  h.gates.queue([gate1('FAILED', [FINDING])], [gate1('FAILED', [FINDING])], [gate1('FAILED', [FINDING])], [gate1('FAILED', [FINDING])]);
  await h.start(featureStart());
  const blocked = await until(h, (record) => record.state === 'BLOCKED', 30);
  assert.equal(blocked.state, 'BLOCKED');
  assert.equal(blocked.stateBefore, 'SPEC_DRAFTING');
  assert.equal(blocked.counters.specFixRounds, 3);
  assert.equal(h.units.inputs.filter((input) => input.promptId === 'fix-spec').length, 3);
  assert.equal(h.notifier.ofKind('blocked').length, 1);
  assert.equal(h.docs.calls.of('publishSpec').length, 0);
});
