import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildSpecFiles } from '@railhand/core-testkit';
import { at, makeFixture, put, read } from './helpers.ts';

test('TC-1106 publishSpec writes the spec files and a pending review', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const links = await runtime.docs.publishSpec('TASK-0001', buildSpecFiles());
  assert.equal(links.root, join(dir, 'stories/TASK-0001/spec/index.md'));
  assert.equal(links.parts.length, 2);
  assert.match(await read(dir, 'stories/TASK-0001/spec/01-add-endpoint.md'), /Part 1/);
  const review = await read(dir, 'stories/TASK-0001/spec-review.md');
  assert.match(review, /^decision: pending$/m);
  assert.match(review, /How to review/);
  assert.deepEqual(await runtime.docs.readReview('TASK-0001'), { decision: 'pending', comments: [] });
});

test('TC-1106 readReview binds a line to a spec file and startNewReview keeps the old file', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await runtime.docs.publishSpec('TASK-0001', buildSpecFiles({ parts: [{ number: 1, title: 'Api', slug: 'api', content: 'x' }] }));
  const path = join(dir, 'stories/TASK-0001/spec-review.md');
  const text = (await read(dir, 'stories/TASK-0001/spec-review.md')).replace('decision: pending', 'decision: changes-requested');
  await put(dir, 'stories/TASK-0001/spec-review.md', `${text}01-api.md: rename field\n- general remark\n`);
  const review = await runtime.docs.readReview('TASK-0001');
  assert.equal(review.decision, 'changes-requested');
  assert.equal(review.comments.length, 2);
  assert.equal(at(review.comments, 0).file, '01-api.md');
  assert.equal(at(review.comments, 0).text, 'rename field');
  assert.equal(at(review.comments, 1).file, undefined);
  assert.equal(at(review.comments, 1).text, 'general remark');
  await runtime.docs.startNewReview('TASK-0001');
  assert.match(await read(dir, 'stories/TASK-0001/spec-review-01.md'), /changes-requested/);
  assert.equal((await runtime.docs.readReview('TASK-0001')).decision, 'pending');
  await runtime.docs.startNewReview('TASK-0001');
  assert.ok((await stat(join(dir, 'stories/TASK-0001/spec-review-02.md'))).isFile());
  assert.ok(path.length > 0);
});

test('TC-1106 publishSpec writes the clarifications log, and the comments end at the next heading', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const links = await runtime.docs.publishSpec('TASK-0001', buildSpecFiles({ clarifications: '# Decisions\n' }));
  assert.equal(links.clarifications, join(dir, 'stories/TASK-0001/files/decisions.md'));
  assert.equal(await read(dir, 'stories/TASK-0001/files/decisions.md'), '# Decisions\n');
  const review = 'stories/TASK-0001/spec-review.md';
  await put(dir, review, `${await read(dir, review)}first\n## Notes\nnot a comment\n`);
  assert.deepEqual((await runtime.docs.readReview('TASK-0001')).comments.map((comment) => comment.text), ['first']);
});

test('TC-1106 a changed spec removes the old part file and an invalid decision stays pending with a problem', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await runtime.docs.publishSpec('TASK-0001', buildSpecFiles());
  await runtime.docs.publishSpec('TASK-0001', buildSpecFiles({ parts: [{ number: 1, title: 'New', slug: 'new', content: 'y' }] }));
  await assert.rejects(stat(join(dir, 'stories/TASK-0001/spec/01-add-endpoint.md')));
  await put(dir, 'stories/TASK-0001/spec-review.md', '---\ndecision: aproved\n---\n');
  assert.equal((await runtime.docs.readReview('TASK-0001')).decision, 'pending');
  assert.match(await read(dir, 'ATTENTION.md'), /decision must be pending, approved or changes-requested/);
  await put(dir, 'stories/TASK-0001/spec-review.md', '---\ndecision: [\n---\n');
  assert.equal((await runtime.docs.readReview('TASK-0001')).decision, 'pending');
  await put(dir, 'stories/TASK-0001/spec-review.md', '---\ndecision: approved\n---\n## Comments\n');
  assert.equal((await runtime.docs.readReview('TASK-0001')).decision, 'approved');
  assert.doesNotMatch(await read(dir, 'ATTENTION.md'), /decision must be/);
});
