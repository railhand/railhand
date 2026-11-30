import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { specHashOf } from '../../src/workflow/spec-docs.ts';
import { buildSpec } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import { KEY, partOf, setupStory } from './part-setup.ts';

test('TC-314 a retry of the sub-task creation after a crash leaves one sub-task with the title of the part', async (t) => {
  const h = await makeHarness(t);
  await h.start(featureStart());
  const spec = buildSpec();
  const action = { kind: 'upsert-subtasks' as const, storyKey: KEY, idempotencyKey: 'k', parts: spec.parts.map((part) => ({ number: part.number, title: `[AI] ${String(part.number).padStart(2, '0')} ${part.title}`, slug: part.slug, delivers: part.delivers, requirementIds: part.requirementIds, dependsOn: part.dependsOn, specHash: specHashOf(part) })) };
  await h.executor.execute([action]);
  await h.executor.execute([action]);
  assert.deepEqual(h.tracker.subTaskKeys(KEY), [`${KEY}-01`, `${KEY}-02`]);
  const issue = await h.tracker.readIssue(`${KEY}-01`);
  assert.equal(issue.title, '[AI] 01 Add endpoint');
  assert.match(issue.text, /Requirements: REQ-001/);
  const record = await h.record(KEY);
  assert.deepEqual(record.parts.map((part) => [part.number, part.state, part.subTaskKey]), [[1, 'PLANNING', `${KEY}-01`], [2, 'PLANNING', `${KEY}-02`]]);
  assert.deepEqual(h.tracker.blockedBy(`${KEY}-02`), [`${KEY}-01`]);
});

test('TC-315 a changed part goes back to planning, a removed part is closed and kept, a done part stays', async (t) => {
  const h = await setupStory(t, 'SPEC_REVIEW', [partOf(1, { specHash: 'old' }), partOf(2, { slug: 'two', state: 'DONE', specHash: 'old' })]);
  const spec = buildSpec();
  const first = spec.parts[0];
  assert.ok(first !== undefined);
  const record = await h.record(KEY);
  const part = record.parts[0];
  assert.ok(part !== undefined);
  part.counters.gateRounds = 2;
  part.stateBefore = 'GATES';
  await h.state.save(record);
  const action = { kind: 'upsert-subtasks' as const, storyKey: KEY, idempotencyKey: 'c', parts: [{ number: 1, title: '[AI] 01 Add endpoint', slug: first.slug, delivers: first.delivers, requirementIds: first.requirementIds, dependsOn: [], specHash: specHashOf(first), changed: true }] };
  await h.executor.execute([action, { kind: 'close-subtask', storyKey: KEY, part: 2, idempotencyKey: 'd' }]);
  const after = await h.record(KEY);
  const [one, two] = after.parts;
  assert.equal(one?.state, 'PLANNING');
  assert.equal(one.specHash, specHashOf(first));
  assert.equal(one.counters.gateRounds, 0);
  assert.equal(one.stateBefore, undefined);
  assert.equal(one.branch, 'ai/task-0001-01-add-endpoint');
  assert.equal(two?.removed, true);
  assert.deepEqual(h.tracker.calls.of('closeSubTask').map((call) => call.args[0]), [`${KEY}-02`]);
  assert.equal((await h.tracker.readIssue(`${KEY}-02`)).isFinal, true);
});

test('TC-320 the plan files are written and the plan is attached with the version in the file names', async (t) => {
  const h = await setupStory(t, 'PLANNING', [partOf(1, { state: 'PLAN_REVIEW' })]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  const plan = { plan: '# Plan\nDo it', tasks: [{ id: 'T1', title: 'T1', requirementIds: ['REQ-001'], testCaseIds: ['TC-001'], touches: ['a.kt'], dependsOn: [] }] };
  await h.executor.execute([
    { kind: 'write-plan-files', storyKey: KEY, part: 1, plan },
    { kind: 'attach-plan', storyKey: KEY, part: 1, version: 2, idempotencyKey: 'a' },
    { kind: 'set-part-state', storyKey: KEY, part: 1, to: 'PLANNED', reason: 'plan passed', idempotencyKey: 's', patch: { planVersion: 2, counters: { gateRounds: 0 } }, handle: ['x'] },
  ]);
  const dir = h.paths.subTaskDir(KEY, `${KEY}-01`);
  assert.equal(await readFile(join(dir, 'plan.md'), 'utf8'), '# Plan\nDo it');
  assert.match(await readFile(join(dir, 'tasks.json'), 'utf8'), /"touches"/);
  const names = h.tracker.storedFiles(`${KEY}-01`).map((file) => file.name).sort();
  assert.deepEqual(names, ['plan-01-add-endpoint-v2.md', 'spec-01-add-endpoint.md', 'tasks-01-add-endpoint-v2.json']);
  const record = await h.record(KEY);
  assert.equal(record.parts.at(0)?.state, 'PLANNED');
  assert.equal(record.parts.at(0)?.planVersion, 2);
  assert.equal(record.parts.at(0)?.expected?.status, 'PLANNED');
  assert.ok(record.handled.commentIds.includes('x'));
});

test('TC-317 set-dependencies keeps old links, adds new ones and writes them to the tracker', async (t) => {
  const h = await setupStory(t, 'PLANNING', [partOf(1, { state: 'PLANNED' }), partOf(2, { state: 'PLANNED', dependsOn: [3] }), partOf(3, { state: 'PLANNED' })]);
  await h.executor.execute([{ kind: 'set-dependencies', storyKey: KEY, edges: [{ from: 1, to: 2 }], idempotencyKey: 'dep' }]);
  const record = await h.record(KEY);
  assert.deepEqual(record.parts.at(1)?.dependsOn, [1, 3]);
  assert.deepEqual(h.tracker.blockedBy(`${KEY}-02`), [`${KEY}-01`, `${KEY}-03`]);
});

test('TC-317 the spec hash of a part document is the SHA-256 of its content, with a fixed value (AC-317.2)', () => {
  assert.equal(specHashOf({ content: 'x' }), '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881');
});
