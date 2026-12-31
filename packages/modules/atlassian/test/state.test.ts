import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStoryRecord, buildSubTaskInput } from '@railhand/core-testkit';
import { FakeJira } from './fake-jira.ts';
import { makeModule, makeOnFake } from './helpers.ts';

function history(count: number): { time: string; to: 'ANALYZING'; reason: string }[] {
  return Array.from({ length: count }, (_unused, index) => ({ time: '2026-10-28T09:00:00Z', to: 'ANALYZING' as const, reason: `entry ${String(index)}` }));
}

function storyFake(): FakeJira {
  const fake = new FakeJira();
  fake.addIssue({ key: 'TASK-1', labels: ['railhand'] });
  return fake;
}

test('TC-1804 save keeps 20 history entries in the property and all 50 in the attachment', async (t) => {
  const fake = storyFake();
  const { store } = await makeOnFake(t, fake);
  await store.save(buildStoryRecord({ key: 'TASK-1', history: history(50) }));
  const property = fake.issues.get('TASK-1')?.properties.get('railhand') as { record: { history: unknown[]; revision: number } };
  assert.equal(property.record.history.length, 20);
  assert.equal(property.record.revision, 4);
  const file = fake.issues.get('TASK-1')?.attachments.find((entry) => entry.filename === 'state-history.json');
  assert.ok(file);
  assert.equal((JSON.parse(file.content) as unknown[]).length, 50);
  assert.equal((await store.load('TASK-1'))?.history.length, 50);
});

test('TC-1804 a second save with the same history length does not upload the attachment again', async (t) => {
  const { store, server } = await makeOnFake(t, storyFake());
  const record = buildStoryRecord({ key: 'TASK-1', history: history(30) });
  await store.save(record);
  await store.save(record);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/TASK-1/attachments').length, 1);
});

test('TC-1804 a property over 32768 bytes after the cut fails with kind permanent and the size', async (t) => {
  const fake = storyFake();
  const { store, server } = await makeOnFake(t, fake);
  const big = buildStoryRecord({ key: 'TASK-1', history: history(25), knowledgeVersions: { 'profile.md': 'x'.repeat(40_000) } });
  await assert.rejects(store.save(big), (error: Error & { kind?: string; details?: { bytes?: number } }) => {
    return error.kind === 'permanent' && (error.details?.bytes ?? 0) > 40_000 && error.message.includes(String(error.details?.bytes));
  });
  assert.equal(fake.issues.get('TASK-1')?.properties.has('railhand'), false);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/TASK-1/attachments').length, 0);
});

test('TC-1804 load without the history attachment returns the last entries and logs a warning', async (t) => {
  const fake = storyFake();
  const { store, ctx } = await makeOnFake(t, fake);
  await store.save(buildStoryRecord({ key: 'TASK-1', history: history(30) }));
  const issue = fake.issues.get('TASK-1');
  assert.ok(issue);
  issue.attachments = [];
  assert.equal((await store.load('TASK-1'))?.history.length, 20);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn'));
});

test('TC-1804 TC-1812 a failed delete of an old history copy does not block a save and load reads the newest copy', async (t) => {
  const fake = storyFake();
  const denied = { method: 'DELETE', path: '/rest/api/3/attachment/:id', status: 403, json: { errorMessages: ['No permission to delete.'] } };
  const { store, ctx } = await makeModule(t, [denied, ...fake.routes()]);
  await store.save(buildStoryRecord({ key: 'TASK-1', history: history(25) }));
  await store.save(buildStoryRecord({ key: 'TASK-1', history: history(30) }));
  assert.equal(fake.issues.get('TASK-1')?.attachments.length, 2);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn'));
  const reader = await makeOnFake(t, fake);
  assert.equal((await reader.store.load('TASK-1'))?.history.length, 30);
});

test('TC-1804 a history file with more entries than the saved property is cut to the saved length', async (t) => {
  const fake = storyFake();
  const { store } = await makeOnFake(t, fake);
  await store.save(buildStoryRecord({ key: 'TASK-1', history: history(30) }));
  fake.issues.get('TASK-1')?.attachments.push({ id: '9999', filename: 'state-history.json', content: JSON.stringify(history(35)) });
  const loaded = await (await makeOnFake(t, fake)).store.load('TASK-1');
  assert.equal(loaded?.history.length, 30);
  assert.equal(loaded.history[29]?.reason, 'entry 29');
});

test('TC-1804 a failed download of the history file fails the load and keeps the file', async (t) => {
  const fake = storyFake();
  await (await makeOnFake(t, fake)).store.save(buildStoryRecord({ key: 'TASK-1', history: history(50) }));
  const unavailable = { method: 'GET', path: '/rest/api/3/attachment/content/:id', status: 503, json: {} };
  const reader = await makeModule(t, [unavailable, ...fake.routes()]);
  await assert.rejects(reader.store.load('TASK-1'), (error: Error & { kind?: string }) => error.kind === 'transient');
  assert.equal(reader.server.requests.filter((request) => request.method !== 'GET').length, 0);
  const file = fake.issues.get('TASK-1')?.attachments[0];
  assert.equal((JSON.parse(file?.content ?? '[]') as unknown[]).length, 50);
});

test('TC-1804 a history file with bad content is skipped and an older copy is read, so save and load still work', async (t) => {
  const bad = ['not JSON', '{}', '[]', JSON.stringify(Array.from({ length: 30 }, () => null))];
  for (const content of bad) {
    const fake = storyFake();
    const { store, ctx } = await makeOnFake(t, fake);
    await store.save(buildStoryRecord({ key: 'TASK-1', history: history(30) }));
    fake.issues.get('TASK-1')?.attachments.push({ id: '9999', filename: 'state-history.json', content });
    const loaded = await store.load('TASK-1');
    assert.ok(loaded);
    assert.equal(loaded.history.length, 30, content);
    assert.equal(loaded.history[0]?.reason, 'entry 0', content);
    assert.ok(ctx.logs.some((entry) => entry.level === 'warn'), content);
    await store.save(loaded);
    assert.equal((await store.load('TASK-1'))?.history.length, 30, content);
  }
});

test('TC-1804 a history file that is gone (404) gives a warning and the last entries', async (t) => {
  const fake = storyFake();
  await (await makeOnFake(t, fake)).store.save(buildStoryRecord({ key: 'TASK-1', history: history(30) }));
  const gone = { method: 'GET', path: '/rest/api/3/attachment/content/:id', status: 404, json: {} };
  const reader = await makeModule(t, [gone, ...fake.routes()]);
  assert.equal((await reader.store.load('TASK-1'))?.history.length, 20);
  assert.ok(reader.ctx.logs.some((entry) => entry.level === 'warn'));
});

test('TC-1804 load fails for a record of a newer schema and gives undefined for a story without a record', async (t) => {
  const fake = storyFake();
  const { store, tracker } = await makeOnFake(t, fake);
  assert.equal(await store.load('TASK-1'), undefined);
  await tracker.acceptStart({ ref: 'TASK-1', key: 'TASK-1', title: 'x', kind: 'feature', owner: 'jdoe', priority: 3 });
  assert.equal(await store.load('TASK-1'), undefined);
  fake.issues.get('TASK-1')?.properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'jdoe', record: { ...buildStoryRecord({ key: 'TASK-1' }), schemaVersion: 2 } });
  await assert.rejects(store.load('TASK-1'), (error: Error & { kind?: string }) => error.kind === 'permanent');
});

test('TC-1804 listActive skips finished stories and stories without a record', async (t) => {
  const fake = new FakeJira();
  const { store } = await makeOnFake(t, fake);
  await store.save(buildStoryRecord({ key: 'TASK-1', state: 'IMPLEMENTING' }));
  await store.save(buildStoryRecord({ key: 'TASK-2', state: 'DONE' }));
  fake.addIssue({ key: 'TASK-3', labels: ['railhand'] });
  fake.addIssue({ key: 'TASK-4', labels: ['railhand'] }).properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'jdoe', record: buildStoryRecord({ key: 'TASK-4', state: 'CANCELLED' }) });
  assert.deepEqual(await store.listActive(), ['TASK-1']);
  assert.deepEqual(await store.listActive(), ['TASK-1']);
});

test('TC-1805 an existing sub-task is found by its property and no issue is created', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  const input = buildSubTaskInput(1);
  fake.addIssue({ key: 'PAY-5', parent: 'PAY-1', labels: ['railhand'] }).properties.set('railhand', { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: input.state, specHash: input.specHash });
  const { tracker, server } = await makeOnFake(t, fake);
  const ref = await tracker.upsertSubTask('PAY-1', input);
  assert.deepEqual({ key: ref.key, created: ref.created }, { key: 'PAY-5', created: false });
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue').length, 0);
  assert.equal(server.requests.filter((request) => request.method === 'PUT').length, 0);
});

test('TC-1805 a new sub-task gets its property in the create call with the story as parent', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  const { tracker, server } = await makeOnFake(t, fake, { config: { jira: { subTask: { issueType: 'Subtask' } } } });
  const ref = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(2));
  assert.equal(ref.created, true);
  const body = server.requestsTo('POST', '/rest/api/3/issue')[0]?.json as { fields: { parent: { key: string }; issuetype: { name: string }; project: { key: string } }; properties: { key: string; value: { number: number } }[] };
  assert.deepEqual([body.fields.parent.key, body.fields.issuetype.name, body.fields.project.key], ['PAY-1', 'Subtask', 'PAY']);
  assert.equal(body.properties[0]?.value.number, 2);
});

test('TC-1805 a changed spec hash updates the sub-task and its property', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  fake.addIssue({ key: 'PAY-5', parent: 'PAY-1', labels: ['railhand'] }).properties.set('railhand', { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'PLANNING', specHash: 'old' });
  const { tracker } = await makeOnFake(t, fake);
  await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1, { specHash: 'new', title: 'New title' }));
  assert.equal(fake.issues.get('PAY-5')?.summary, 'New title');
  assert.equal((fake.issues.get('PAY-5')?.properties.get('railhand') as { specHash: string }).specHash, 'new');
});

test('TC-1805 a sub-task that this instance made or found is found again without reading the story', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  const { tracker, server } = await makeOnFake(t, fake);
  const first = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1));
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-1').length, 1);
  const second = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1, { specHash: 'new' }));
  assert.deepEqual({ key: second.key, created: second.created }, { key: first.key, created: false });
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-1').length, 1);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue').length, 1);
  assert.equal((fake.issues.get(first.key)?.properties.get('railhand') as { specHash: string }).specHash, 'new');
});

test('TC-1805 a sub-task that the search index does not return yet is found by the story and not created twice', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  const emptySearch = { method: 'POST', path: '/rest/api/3/search/jql', json: { issues: [], isLast: true } };
  const first = await makeModule(t, [emptySearch, ...fake.routes()]);
  const created = await first.tracker.upsertSubTask('PAY-1', buildSubTaskInput(1));
  assert.equal(created.created, true);
  const again = await makeModule(t, [emptySearch, ...fake.routes()]);
  const found = await again.tracker.upsertSubTask('PAY-1', buildSubTaskInput(1));
  assert.deepEqual({ key: found.key, created: found.created }, { key: created.key, created: false });
  assert.equal(again.server.requestsTo('POST', '/rest/api/3/issue').length, 0);
  assert.equal(again.server.requestsTo('POST', '/rest/api/3/search/jql').length, 0);
  assert.equal([...fake.issues.values()].filter((issue) => issue.parent === 'PAY-1').length, 1);
});

test('TC-1805 a remembered sub-task that is gone is not used and the sub-tasks of the story are read again', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'] });
  const { tracker } = await makeOnFake(t, fake);
  const first = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1));
  fake.issues.delete(first.key);
  const again = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1));
  assert.equal(again.created, true);
});
