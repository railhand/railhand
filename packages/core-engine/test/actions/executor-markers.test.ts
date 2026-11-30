import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSpec } from '../builders.ts';
import { KEY, partOf, setupStory } from './part-setup.ts';

const SPEC_FILES = { index: '# Spec', parts: buildSpec().parts.map((part) => ({ number: part.number, title: part.title, slug: part.slug, content: part.content })) };

test('publish-spec with the same key publishes once, also after a restart of the executor', async (t) => {
  const h = await setupStory(t, 'SPEC_DRAFTING', []);
  const action = { kind: 'publish-spec' as const, storyKey: KEY, spec: SPEC_FILES, patch: { counters: { specFixRounds: 0 } }, idempotencyKey: `railhand:${KEY}:publish-1` };
  await h.executor.execute([action]);
  await h.executor.execute([action]);
  assert.equal(h.docs.calls.of('publishSpec').length, 1);
  const saved = await h.record(KEY);
  assert.ok(saved.handled.commentIds.includes(action.idempotencyKey));
  await h.executor.execute([{ ...action, idempotencyKey: `railhand:${KEY}:publish-2` }]);
  assert.equal(h.docs.calls.of('publishSpec').length, 2, 'a new gate round has a new key and publishes again');
});

test('a publish that was done but whose links were lost publishes again', async (t) => {
  const h = await setupStory(t, 'SPEC_DRAFTING', []);
  const record = await h.record(KEY);
  record.handled.commentIds.push(`railhand:${KEY}:publish-1`);
  await h.state.save(record);
  await h.executor.execute([{ kind: 'publish-spec', storyKey: KEY, spec: SPEC_FILES, patch: {}, idempotencyKey: `railhand:${KEY}:publish-1` }]);
  assert.equal(h.docs.calls.of('publishSpec').length, 1, 'the saved links are missing, so the store gets the spec again');
});

test('start-new-review with the same key starts one review', async (t) => {
  const h = await setupStory(t, 'SPEC_REVIEW', []);
  const action = { kind: 'start-new-review' as const, storyKey: KEY, idempotencyKey: `railhand:${KEY}:review-1` };
  await h.executor.execute([action, action]);
  assert.equal(h.docs.calls.of('startNewReview').length, 1);
  await h.executor.execute([{ ...action, idempotencyKey: `railhand:${KEY}:review-2` }]);
  assert.equal(h.docs.calls.of('startNewReview').length, 2);
});

test('set-dependencies with the same key sets the links once', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1), partOf(2, { branch: undefined, subTaskKey: `${KEY}-02` })]);
  h.tracker.calls.calls.length = 0;
  const action = { kind: 'set-dependencies' as const, storyKey: KEY, edges: [{ from: 1, to: 2 }], idempotencyKey: `railhand:${KEY}:part-02:plan-1:deps` };
  await h.executor.execute([action, action]);
  assert.equal(h.tracker.calls.of('setBlockedBy').length, 1);
  assert.deepEqual((await h.record(KEY)).parts.find((part) => part.number === 2)?.dependsOn, [1]);
  await h.executor.execute([{ ...action, idempotencyKey: `${action.idempotencyKey}2`, edges: [{ from: 1, to: 2 }] }]);
  assert.equal(h.tracker.calls.of('setBlockedBy').length, 2);
});
