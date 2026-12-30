import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildSpecFiles, buildSubTaskInput, expectOrchError } from '@railhand/core-testkit';
import { at, makeFixture, openStory, read } from './helpers.ts';

test('TC-1108 upsertSubTask twice gives one file, attach replaces by name, close keeps the file', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker, docs } = fixture.runtime;
  await docs.publishSpec(key, buildSpecFiles());
  const first = await tracker.upsertSubTask(key, buildSubTaskInput(1, { branch: 'ai/task-0001-01', pr: { number: 3, url: 'https://github.com/o/r/pull/3' } }));
  const second = await tracker.upsertSubTask(key, buildSubTaskInput(1, { state: 'CODING' }));
  assert.equal(first.key, 'TASK-0001-01');
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.deepEqual(await readdir(join(fixture.dir, `stories/${key}/subtasks`)), ['TASK-0001-01.md']);
  const text = await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-01.md`);
  for (const line of ['key: TASK-0001-01', 'part: 1', 'state: CODING', 'dependsOn: []']) assert.match(text, new RegExp(`^${line.replace('[', '\\[').replace(']', '\\]')}$`, 'm'));
  assert.match(text, /REQ-001/);
  assert.match(text, /\[Spec part\]\(\.\.\/spec\/01-add-endpoint\.md\)/);
  await tracker.attach('TASK-0001-01', [{ name: 'plan-01-x-v1.md', content: 'one' }, { name: 'tasks-v1.json', content: '{}' }]);
  await tracker.attach('TASK-0001-01', [{ name: 'plan-01-x-v1.md', content: 'two' }]);
  assert.deepEqual(await readdir(join(fixture.dir, `stories/${key}/subtasks/TASK-0001-01`)), ['plan-01-x-v1.md', 'tasks-v1.json']);
  assert.equal(await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-01/plan-01-x-v1.md`), 'two');
  const linked = await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-01.md`);
  assert.match(linked, /\[Plan\]\(TASK-0001-01\/plan-01-x-v1\.md\)/);
  assert.match(linked, /\[Tasks\]\(TASK-0001-01\/tasks-v1\.json\)/);
  await tracker.closeSubTask('TASK-0001-01');
  assert.match(await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-01.md`), /^state: CANCELLED$/m);
  assert.match(await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-01.md`), /\[Plan\]/);
});

test('TC-1108 the links point to version 10 of the plan and the tasks, not to version 9', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  await tracker.upsertSubTask(key, buildSubTaskInput(1));
  // The last version has another slug that sorts before the old one, as after a changed spec.
  const names = ['plan-01-web-v2.md', 'plan-01-web-v9.md', 'plan-01-api-v10.md', 'tasks-01-web-v9.json', 'tasks-01-api-v10.json'];
  await tracker.attach('TASK-0001-01', names.map((name) => ({ name, content: 'x' })));
  const text = await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-01.md`);
  assert.match(text, /\[Plan\]\(TASK-0001-01\/plan-01-api-v10\.md\)/);
  assert.match(text, /\[Tasks\]\(TASK-0001-01\/tasks-01-api-v10\.json\)/);
});

test('TC-1108 dependsOn, setBlockedBy and story attachments', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  await tracker.upsertSubTask(key, buildSubTaskInput(1));
  await tracker.upsertSubTask(key, buildSubTaskInput(2, { dependsOn: [1] }));
  assert.match(await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-02.md`), /^dependsOn: \[TASK-0001-01\]$/m);
  await tracker.setBlockedBy('TASK-0001-02', ['TASK-0001-01', 'TASK-0001-01']);
  assert.match(await read(fixture.dir, `stories/${key}/subtasks/TASK-0001-02.md`), /^dependsOn: \[TASK-0001-01\]$/m);
  await tracker.attach(key, [{ name: 'requirements.md', content: 'r' }, { name: 'bin.dat', content: new Uint8Array([1, 2, 3]) }]);
  const issue = await tracker.readIssue(key);
  assert.deepEqual(issue.attachments.map((file) => file.name), ['bin.dat', 'requirements.md']);
  assert.deepEqual([...(await at(issue.attachments).read())], [1, 2, 3]);
  const sub = await tracker.readIssue('TASK-0001-02');
  assert.match(sub.url ?? '', /subtasks[\\/]TASK-0001-02\.md$/, 'the URL of a sub-task is its own file');
  assert.equal(sub.status, 'PLANNING');
  assert.equal(sub.isFinal, false);
  assert.equal((await tracker.setStatus('TASK-0001-02', 'DONE')).status, 'DONE');
  assert.equal((await tracker.readIssue('TASK-0001-02')).isFinal, true);
  assert.deepEqual(await tracker.readSignals('TASK-0001-02', { status: 'DONE' }), []);
});

test('TC-1108 bad keys and bad attachment names are refused with an OrchError', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  for (const name of ['../x', 'a/b', '..', '', 'a\\b']) await expectOrchError(() => tracker.attach(key, [{ name, content: 'x' }]));
  await expectOrchError(() => tracker.readIssue('../../etc'));
  await expectOrchError(() => tracker.closeSubTask('TASK-0001-09'));
  await expectOrchError(() => tracker.closeSubTask(key));
  await expectOrchError(() => tracker.setBlockedBy('TASK-0001-09', []));
  await expectOrchError(() => tracker.upsertSubTask('TASK-0099', buildSubTaskInput(1)));
  await expectOrchError(() => tracker.setStatus('TASK-0099', 'DONE'));
  await expectOrchError(() => tracker.readIssue('TASK-0001-09'));
  assert.equal(await tracker.findUserByEmail('a@yourcompany.example'), undefined);
});

test('TC-1108 postMessage is idempotent by marker and readIssue shows the comments', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  const one = await tracker.postMessage(key, { marker: 'railhand:a', body: 'first' });
  const again = await tracker.postMessage(key, { marker: 'railhand:a', body: 'first' });
  fixture.clock.advance(1000);
  const two = await tracker.postMessage(key, { marker: 'railhand:b', body: 'second' });
  assert.equal(one.id, again.id);
  assert.notEqual(one.id, two.id);
  assert.deepEqual((await tracker.readIssue(key)).comments.map((comment) => comment.body), ['first', 'second']);
});

test('two upsertSubTask calls at the same time create the file once', async (t) => {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const { tracker } = fixture.runtime;
  const results = await Promise.all([tracker.upsertSubTask(key, buildSubTaskInput(1)), tracker.upsertSubTask(key, buildSubTaskInput(1, { state: 'CODING' }))]);
  assert.deepEqual(results.map((result) => result.created).sort(), [false, true]);
});
