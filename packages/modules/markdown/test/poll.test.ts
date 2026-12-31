import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildQuestionRound, buildSpecFiles, buildStoryRecord, buildSubTaskInput } from '@railhand/core-testkit';
import { makeFixture, openStory, put, read, storyText, touch } from './helpers.ts';

const NOW = '2026-10-28T10:00:00Z';

test('TC-1109 request resume gives a signal and clearRequest removes only that line', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const path = join(fixture.dir, `stories/${key}/story.md`);
  const before = await read(fixture.dir, `stories/${key}/story.md`);
  const withRequest = before.replace('type: feature\n', 'type: feature  # keep this comment\nrequest: resume\n');
  await put(fixture.dir, `stories/${key}/story.md`, withRequest);
  await touch(path, 5);
  const { tracker } = fixture.runtime;
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  assert.deepEqual((await tracker.readSignals(key, { status: 'x' })).map((signal) => signal.kind), ['resume']);
  await tracker.clearRequest(key);
  assert.equal(await read(fixture.dir, `stories/${key}/story.md`), withRequest.replace('request: resume\n', ''));
  assert.deepEqual(await tracker.readSignals(key, { status: 'x' }), []);
  await tracker.clearRequest(key);
});

test('TC-1109 cancel and refine map to cancel and needs-refinement, CRLF stays byte for byte', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  for (const [request, kind] of [['cancel', 'cancel'], ['refine', 'needs-refinement']] as const) {
    await put(fixture.dir, `stories/${key}/story.md`, `---\r\nstatus: ready\r\ntype: feature\r\ntitle: T\r\nrequest: ${request}\r\n---\r\nBody\r\n`);
    await touch(join(fixture.dir, `stories/${key}/story.md`), request === 'cancel' ? 10 : 20);
    assert.deepEqual((await tracker.readSignals(key, { status: 'x' })).map((signal) => signal.kind), [kind]);
  }
  await tracker.clearRequest(key);
  assert.equal(await read(fixture.dir, `stories/${key}/story.md`), '---\r\nstatus: ready\r\ntype: feature\r\ntitle: T\r\n---\r\nBody\r\n');
});

test('TC-1109 clearRequest removes the request line of a story file with a BOM and keeps the BOM', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  const bom = '\uFEFF';
  for (const [index, eol] of ['\r\n', '\n'].entries()) {
    const text = `${bom}${storyText({ request: 'resume' }, 'Body\n', eol)}`;
    await put(fixture.dir, `stories/${key}/story.md`, text);
    await touch(join(fixture.dir, `stories/${key}/story.md`), 10 * (index + 1));
    assert.deepEqual((await tracker.readSignals(key, { status: 'x' })).map((signal) => signal.kind), ['resume']);
    await tracker.clearRequest(key);
    assert.equal(await read(fixture.dir, `stories/${key}/story.md`), text.replace(`request: resume${eol}`, ''));
    assert.deepEqual(await tracker.readSignals(key, { status: 'x' }), []);
  }
});

test('TC-1119 readSignals reports an answered round and the decision of the review, and nothing for a sub-task', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker, docs } = fixture.runtime;
  await tracker.postQuestions(key, buildQuestionRound(1));
  await docs.publishSpec(key, buildSpecFiles());
  const kinds = async (of: string): Promise<string[]> => (await tracker.readSignals(of, { status: 'x' })).map((signal) => signal.kind);
  const change = async (rel: string, from: string, to: string): Promise<void> => {
    await put(fixture.dir, rel, (await read(fixture.dir, rel)).replace(from, to));
  };
  assert.deepEqual(await kinds(key), []);
  await change(`stories/${key}/questions/round-01.md`, 'status: open', 'status: answered');
  await change(`stories/${key}/spec-review.md`, 'decision: pending', 'decision: approved');
  assert.deepEqual(await kinds(key), ['answered', 'approved']);
  await change(`stories/${key}/spec-review.md`, 'decision: approved', 'decision: changes-requested');
  assert.deepEqual(await kinds(key), ['answered', 'changes-requested']);
  const sub = await tracker.upsertSubTask(key, buildSubTaskInput(1));
  assert.deepEqual(await kinds(sub.key), []);
});

test('TC-1110 unchanged person files are not parsed again', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker, state } = fixture.runtime;
  await tracker.postQuestions(key, buildQuestionRound(1));
  await state.save(buildStoryRecord({ key, state: 'NEEDS_REFINEMENT', history: [{ time: NOW, to: 'NEEDS_REFINEMENT', reason: 'x' }] }));
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  const saved = await state.load(key);
  assert.deepEqual(Object.keys(saved?.handled.fileHashes ?? {}).sort(), ['questions/round-01.md', 'story.md']);
  fixture.parseCalls.length = 0;
  assert.deepEqual(await tracker.listChanged(undefined), []);
  assert.deepEqual(await tracker.listChanged('2026-10-28T09:00:00Z'), []);
  assert.equal(fixture.parseCalls.length, 0);
  await put(fixture.dir, `stories/${key}/story.md`, '---\nstatus: ready\ntype: feature\ntitle: Changed title\n---\nNew text\n');
  await touch(join(fixture.dir, `stories/${key}/story.md`), 30);
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  assert.equal(fixture.parseCalls.length, 1);
});

test('TC-1110 a touched file with the same content is not changed and not parsed', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker, state } = fixture.runtime;
  await state.save(buildStoryRecord({ key, state: 'ANALYZING' }));
  await tracker.listChanged(undefined);
  await touch(join(fixture.dir, `stories/${key}/story.md`), 40);
  fixture.parseCalls.length = 0;
  assert.deepEqual(await tracker.listChanged(undefined), []);
  assert.equal(fixture.parseCalls.length, 0);
  assert.ok((await state.load(key))?.handled.fileMtimes?.['story.md'] !== undefined);
});

test('TC-1111 a story file with broken YAML does not throw and shows the reason', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker, state } = fixture.runtime;
  await state.save(buildStoryRecord({ key, state: 'BLOCKED' }));
  await tracker.listChanged(undefined);
  await put(fixture.dir, `stories/${key}/story.md`, '---\nstatus: [ready\ntitle: "x\n---\nBody\n');
  await touch(join(fixture.dir, `stories/${key}/story.md`), 50);
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  const attention = await read(fixture.dir, 'ATTENTION.md');
  assert.match(attention, new RegExp(`stories/${key}/story\\.md`));
  assert.match(attention, /not valid YAML/);
  assert.deepEqual(await tracker.readSignals(key, { status: 'x' }), []);
  await assert.rejects(tracker.readIssue(key), /cannot be used/);
  const logs = (fixture.runtime.env.ctx as unknown as { logs: { level: string; message: string }[] }).logs;
  assert.ok(logs.some((entry) => entry.level === 'warn' && entry.message.includes('person file')));
  assert.deepEqual(await tracker.listChanged(undefined), []);
  await put(fixture.dir, `stories/${key}/story.md`, '---\nstatus: ready\ntype: feature\ntitle: Fixed\n---\nOk\n');
  await touch(join(fixture.dir, `stories/${key}/story.md`), 60);
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  assert.doesNotMatch(await read(fixture.dir, 'ATTENTION.md'), /not valid YAML/);
});

test('TC-1111 an invalid round status or review decision is a problem and a removed file is forgotten', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker, state } = fixture.runtime;
  await tracker.postQuestions(key, buildQuestionRound(1));
  await state.save(buildStoryRecord({ key, state: 'NEEDS_REFINEMENT' }));
  await tracker.listChanged(undefined);
  const round = join(fixture.dir, `stories/${key}/questions/round-01.md`);
  await put(fixture.dir, `stories/${key}/questions/round-01.md`, '---\nstatus: done\n---\n');
  await touch(round, 70);
  await put(fixture.dir, `stories/${key}/spec-review.md`, '---\ndecision: maybe\n---\n');
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  const attention = await read(fixture.dir, 'ATTENTION.md');
  assert.match(attention, /status must be open or answered/);
  assert.match(attention, /decision must be pending, approved or changes-requested/);
  assert.deepEqual(await tracker.readSignals(key, { status: 'x' }), []);
  await (await import('node:fs/promises')).rm(round);
  await (await import('node:fs/promises')).rm(join(fixture.dir, `stories/${key}/spec-review.md`));
  assert.deepEqual(await tracker.listChanged(undefined), [key]);
  assert.doesNotMatch(await read(fixture.dir, 'ATTENTION.md'), /status must be open/);
  assert.deepEqual(Object.keys((await state.load(key))?.handled.fileHashes ?? {}), ['story.md']);
});

test('TC-1112 BOARD.md has one row for each story and ATTENTION.md has the round file path', async (t) => {
  const fixture = await makeFixture(t);
  const one = await openStory(fixture, 'one.md');
  const two = await openStory(fixture, 'two.md');
  const { tracker, state, notifier } = fixture.runtime;
  await tracker.postQuestions(one, buildQuestionRound(1));
  await state.save(buildStoryRecord({ key: one, state: 'NEEDS_REFINEMENT', owner: 'jdoe', history: [{ time: '2026-10-28T09:00:00Z', to: 'NEEDS_REFINEMENT', reason: 'q' }] }));
  await state.save(buildStoryRecord({ key: two, state: 'IMPLEMENTING', parts: [], pullRequestUrl: 'https://github.com/o/r/pull/9' }));
  const board = await read(fixture.dir, 'BOARD.md');
  const rows = board.split('\n').filter((line) => line.startsWith('| [TASK'));
  assert.equal(rows.length, 2);
  assert.match(rows[0] ?? '', /\[TASK-0001\]\(stories\/TASK-0001\/story\.md\) \| Add discount endpoint \| NEEDS_REFINEMENT \| jdoe: answer the questions in questions\/round-01\.md \|/);
  assert.match(rows[1] ?? '', /IMPLEMENTING \| railhand: works on the step IMPLEMENTING \| \[PR 1\]\(https:\/\/github\.com\/o\/r\/pull\/9\)/);
  const attention = await read(fixture.dir, 'ATTENTION.md');
  assert.match(attention, /stories\/TASK-0001\/questions\/round-01\.md/);
  assert.doesNotMatch(attention, /TASK-0002/);
  await notifier.notify({ kind: 'blocked', storyKey: two, title: 'Blocked', action: 'Look at the report', where: `stories/${two}/status.md`, report: 'The report text', recipients: [] });
  await notifier.notify({ kind: 'breaker', storyKey: two, title: 'Breaker', action: 'x', where: 'y', recipients: [] });
  const after = await read(fixture.dir, 'ATTENTION.md');
  assert.match(after, /Look at the report/);
  assert.match(after, /The report text/);
  assert.doesNotMatch(after, /Breaker/);
});

test('TC-1112 a notification stays until its item is done, then it is removed', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { state, notifier } = fixture.runtime;
  await state.save(buildStoryRecord({ key, state: 'SPEC_REVIEW', history: [{ time: '2026-10-28T09:00:00Z', to: 'SPEC_REVIEW', reason: 'x' }] }));
  await notifier.notify({ kind: 'spec-review', storyKey: key, title: 'Spec review', action: 'Review the spec', where: `${fixture.dir}/stories/${key}/spec-review.md`, recipients: [] });
  assert.match(await read(fixture.dir, 'ATTENTION.md'), /\[stories\/TASK-0001\/spec-review\.md\]\(stories\/TASK-0001\/spec-review\.md\)/);
  fixture.clock.advance(3_600_000);
  await state.save(buildStoryRecord({ key, state: 'PLANNING', history: [{ time: '2026-10-28T10:30:00Z', to: 'PLANNING', reason: 'approved' }] }));
  assert.match(await read(fixture.dir, 'ATTENTION.md'), /Nothing waits for you now/);
  await notifier.notify({ kind: 'best-practices-missing', title: 'Missing', action: 'Add the file', where: 'https://example.com/x', recipients: [] });
  assert.match(await read(fixture.dir, 'ATTENTION.md'), /<https:\/\/example\.com\/x>/);
  fixture.clock.advance(15 * 86_400_000);
  await fixture.runtime.overview.refresh();
  assert.match(await read(fixture.dir, 'ATTENTION.md'), /Nothing waits for you now/);
});

test('TC-1113 a story that is DONE for more than 30 days moves to archive', async (t) => {
  const fixture = await makeFixture(t);
  const old = await openStory(fixture, 'old.md');
  const recent = await openStory(fixture, 'recent.md');
  const { tracker, state } = fixture.runtime;
  await state.save(buildStoryRecord({ key: old, state: 'DONE', history: [{ time: '2026-09-27T09:00:00Z', to: 'DONE', reason: 'merged' }] }));
  await state.save(buildStoryRecord({ key: recent, state: 'CANCELLED', history: [{ time: '2026-10-20T09:00:00Z', to: 'CANCELLED', reason: 'no' }] }));
  await tracker.listChanged(undefined);
  assert.deepEqual(await readdir(join(fixture.dir, 'archive')), [old]);
  assert.deepEqual(await readdir(join(fixture.dir, 'stories')), [recent]);
  assert.ok((await stat(join(fixture.dir, `archive/${old}/state.json`))).isFile());
  assert.equal((await state.load(old))?.state, 'DONE');
  assert.equal((await tracker.readIssue(old)).isFinal, true);
  assert.deepEqual(await state.listActive(), []);
  const board = await read(fixture.dir, 'BOARD.md');
  assert.doesNotMatch(board, new RegExp(old), 'the board has no row for an archived story');
  const next = await openStory(fixture, 'next.md');
  assert.equal(next, 'TASK-0003');
});

test('archiving removes stale file problems of the story from ATTENTION.md', async (t) => {
  const fixture = await makeFixture(t);
  const old = await openStory(fixture, 'old.md');
  const { tracker, state } = fixture.runtime;
  await state.save(buildStoryRecord({ key: old, state: 'DONE', history: [{ time: '2026-09-27T09:00:00Z', to: 'DONE', reason: 'merged' }] }));
  fixture.runtime.env.attention.report(`stories/${old}/story.md`, 'old problem');
  await fixture.runtime.overview.refresh();
  assert.match(await read(fixture.dir, 'ATTENTION.md'), /old problem/);
  await tracker.listChanged(undefined);
  assert.deepEqual(await readdir(join(fixture.dir, 'archive')), [old]);
  assert.doesNotMatch(await read(fixture.dir, 'ATTENTION.md'), /old problem/);
});
