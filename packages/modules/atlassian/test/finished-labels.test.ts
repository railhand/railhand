import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StartRequest, StoryState } from '@railhand/core-api';
import { buildStoryRecord } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { FakeJira, type FakeIssue } from './fake-jira.ts';
import { makeModule, makeOnFake, type Made } from './helpers.ts';

const SINCE = '2026-10-28T10:00:00Z';
const editOf = (made: Made, key: string): unknown[] => made.server.requestsTo('PUT', `/rest/api/3/issue/${key}`).map((request) => request.json);
const writesOf = (made: Made): number => made.server.requests.filter((request) => request.method !== 'GET' && request.path !== '/rest/api/3/search/jql').length;
const jqlOf = (made: Made): string[] => made.server.requestsTo('POST', '/rest/api/3/search/jql').map((request) => (request.json as { jql: string }).jql);
const labelsOf = (fake: FakeJira, key: string): string[] => fake.issues.get(key)?.labels ?? [];

/** A story as an earlier version left it: a record in `state` and still the label of the orchestrator. */
function tracked(fake: FakeJira, key: string, state: StoryState, owner = 'jdoe', assignee = owner): FakeIssue {
  const issue = fake.addIssue({ key, labels: ['railhand'], assignee });
  issue.properties.set('railhand', { schemaVersion: 1, kind: 'story', owner, record: buildStoryRecord({ key, owner, state }) });
  return issue;
}

function subTask(fake: FakeJira, key: string, parent: string): FakeIssue {
  return fake.addIssue({ key, labels: ['railhand'], parent, assignee: 'jdoe', type: { id: '10002', name: 'Sub-task', subtask: true } });
}

test('TC-1849 the save of a finished story replaces the label by <label>-done in one edit, and only once', async (t) => {
  for (const state of ['DONE', 'CANCELLED'] as const) {
    const fake = new FakeJira();
    fake.addIssue({ key: 'PAY-1', labels: ['ai-work', 'backend'], assignee: 'jdoe' });
    const made = await makeOnFake(t, fake, { config: { jira: { label: 'ai-work' } } });
    const record = buildStoryRecord({ key: 'PAY-1', state: 'IMPLEMENTING' });
    await made.store.save(record);
    assert.deepEqual(editOf(made, 'PAY-1'), [], state);
    record.state = state;
    await made.store.save(record);
    await made.store.save(record);
    assert.deepEqual(editOf(made, 'PAY-1'), [{ update: { labels: [{ add: 'ai-work-done' }, { remove: 'ai-work' }] } }], state);
    assert.deepEqual(labelsOf(fake, 'PAY-1'), ['backend', 'ai-work-done'], state);
    assert.equal((await made.store.load('PAY-1'))?.state, state);
  }
});

test('TC-1850 without the right to edit the issue the save of a finished story works, warns, and the next first poll tries again', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'], assignee: 'jdoe' });
  const refused = { method: 'PUT', path: '/rest/api/3/issue/:key', status: 403, json: { errorMessages: ['You do not have permission to edit this issue.'] } };
  const made = await makeModule(t, [refused, ...fake.routes()]);
  await made.store.save(buildStoryRecord({ key: 'PAY-1', state: 'DONE' }));
  assert.equal((await made.store.load('PAY-1'))?.state, 'DONE');
  assert.deepEqual(labelsOf(fake, 'PAY-1'), ['railhand']);
  assert.ok(made.ctx.logs.some((entry) => entry.level === 'warn' && entry.fields?.key === 'PAY-1'));
  // The next start of the orchestrator has the right again. The same holds for a stop between the property write and the edit.
  await (await makeOnFake(t, fake)).tracker.listChanged(undefined);
  assert.deepEqual(labelsOf(fake, 'PAY-1'), ['railhand-done']);
});

test('TC-1850 check() warns, and does not fail, when the account may not edit issues', async (t) => {
  const fake = new FakeJira();
  fake.denied.add('EDIT_ISSUES');
  const made = await makeOnFake(t, fake, { config: { jira: { projects: { PAY: {} } } } });
  const result = await provider.check(made.instance);
  assert.equal(result.ok, true);
  assert.match(result.warnings?.find((entry) => entry.includes('Edit issues')) ?? '', /^PAY: The user has no permission "Edit issues".*finished stories keep the label/);
});

test('TC-1851 only the poll moves the stories that an earlier version finished, in local mode only those of the account', async (t) => {
  const fake = new FakeJira();
  tracked(fake, 'PAY-1', 'DONE', 'jdoe', 'sam');
  tracked(fake, 'PAY-2', 'CANCELLED');
  tracked(fake, 'PAY-3', 'DONE', 'alex');
  tracked(fake, 'PAY-4', 'IMPLEMENTING');
  const made = await makeOnFake(t, fake);
  assert.deepEqual(await made.store.listActive(), ['PAY-4']);
  assert.deepEqual(await made.tracker.findStarts(), []);
  assert.equal(writesOf(made), 0);
  await made.tracker.listChanged(undefined);
  const labels = (): string[][] => ['PAY-1', 'PAY-2', 'PAY-3', 'PAY-4'].map((key) => labelsOf(fake, key));
  assert.deepEqual(labels(), [['railhand-done'], ['railhand-done'], ['railhand'], ['railhand']]);
  await (await makeOnFake(t, fake, { mode: 'service' })).tracker.listChanged(undefined);
  assert.deepEqual(labels(), [['railhand-done'], ['railhand-done'], ['railhand-done'], ['railhand']]);
});

test('TC-1852 a finished story that is reopened or gets the label again does not start, and the poll moves the label back', async (t) => {
  const fake = new FakeJira();
  const issue = fake.addIssue({ key: 'PAY-1', labels: ['railhand'], assignee: 'jdoe' });
  const made = await makeOnFake(t, fake);
  await made.store.save(buildStoryRecord({ key: 'PAY-1', state: 'DONE' }));
  fake.setStatus('PAY-1', 'To Do');
  issue.labels.push('railhand');
  const restarted = await makeOnFake(t, fake);
  assert.deepEqual(await restarted.tracker.findStarts(), []);
  assert.deepEqual(await restarted.store.listActive(), []);
  await restarted.tracker.listChanged(SINCE);
  assert.deepEqual(issue.labels, ['railhand-done']);
  // The record stays, so the engine still refuses an explicit start and the web page says that the story is tracked.
  assert.equal((await restarted.store.load('PAY-1'))?.state, 'DONE');
});

test('TC-1853 the queries without a time filter leave out sub-tasks, and a poll with a time filter keeps them', async (t) => {
  const fake = new FakeJira();
  tracked(fake, 'PAY-1', 'IMPLEMENTING');
  subTask(fake, 'PAY-5', 'PAY-1');
  const made = await makeOnFake(t, fake);
  assert.deepEqual(await made.tracker.findStarts(), []);
  await made.store.listActive();
  await made.tracker.listChanged(undefined);
  await made.tracker.listChanged(SINCE);
  const clause = 'labels = "railhand" AND issuetype not in subTaskIssueTypes()';
  assert.deepEqual(jqlOf(made), [`${clause} ORDER BY created DESC`, `${clause} ORDER BY created DESC`, `${clause} ORDER BY created ASC`, 'labels = "railhand" AND updated >= "2026-10-28 10:55"']);
  assert.equal(made.server.requestsTo('GET', '/rest/api/3/issue/PAY-5/properties/railhand').length, 1);
});

test('TC-1853 an explicit start of a sub-task is a permanent error that writes nothing', async (t) => {
  const fake = new FakeJira();
  const part = { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'CODING', specHash: 'h' };
  subTask(fake, 'PAY-5', 'PAY-1').properties.set('railhand', part);
  subTask(fake, 'PAY-6', 'PAY-1');
  const made = await makeOnFake(t, fake);
  for (const key of ['PAY-5', 'PAY-6']) {
    const request: StartRequest = { ref: key, key, title: key, kind: 'feature', owner: 'jdoe', priority: 3, explicit: true };
    await assert.rejects(made.tracker.acceptStart(request), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes(`${key} is a sub-task`));
  }
  assert.equal(writesOf(made), 0);
  assert.deepEqual(fake.issues.get('PAY-5')?.properties.get('railhand'), part);
});

test('TC-1854 a first poll over the page limit moves the finished stories that it read and then fails', async (t) => {
  const fake = new FakeJira();
  const finished = tracked(fake, 'PAY-1', 'DONE');
  const endless = {
    method: 'POST',
    path: '/rest/api/3/search/jql',
    reply: (request: { json?: unknown }) => {
      const first = (request.json as { nextPageToken?: string }).nextPageToken === undefined;
      return { status: 200, json: { issues: first ? [fake.issueJson(finished)] : [], nextPageToken: 'more', isLast: false } };
    },
  };
  const made = await makeModule(t, [endless, ...fake.routes()]);
  await assert.rejects(made.tracker.listChanged(undefined), (error: Error & { kind?: string }) => error.kind === 'transient' && error.message.includes('2000'));
  assert.deepEqual(finished.labels, ['railhand-done']);
});
