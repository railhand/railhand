import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStoryRecord, fixedClock } from '@railhand/core-testkit';
import { FakeJira } from './fake-jira.ts';
import { fixture, fixtureRoute, makeModule, makeOnFake } from './helpers.ts';

const notTracked = { method: 'GET', path: '/rest/api/3/issue/:key/properties/railhand', status: 404, json: { errorMessages: ['The property does not exist.'] } };

test('TC-1801 findStarts gives the user who added the label as the owner', async (t) => {
  const { tracker } = await makeModule(t, [
    fixtureRoute('GET', '/rest/api/3/myself', 'myself.json'),
    fixtureRoute('GET', '/rest/api/3/priority', 'priorities.json'),
    fixtureRoute('POST', '/rest/api/3/search/jql', 'search-new-start.json'),
    fixtureRoute('GET', '/rest/api/3/issue/PAY-7/changelog', 'changelog-label-added.json'),
    notTracked,
  ], { mode: 'service' });
  const starts = await tracker.findStarts();
  assert.equal(starts.length, 1);
  assert.deepEqual(starts[0], { ref: 'PAY-7', key: 'PAY-7', title: 'Add discount endpoint', kind: 'feature', owner: 'jdoe', priority: 4 });
});

test('TC-1801 findStarts writes nothing and skips an issue that has the property', async (t) => {
  const fake = new FakeJira();
  fake.addStart('PAY-1');
  fake.addStart('PAY-2').properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'jdoe', record: buildStoryRecord({ key: 'PAY-2' }) });
  const { tracker, server } = await makeOnFake(t, fake);
  assert.deepEqual((await tracker.findStarts()).map((start) => start.key), ['PAY-1']);
  assert.equal(server.requests.filter((request) => request.method !== 'GET' && request.path !== '/rest/api/3/search/jql').length, 0);
});

test('TC-1801 a story whose property has no record is a start again after a failed save', async (t) => {
  const fake = new FakeJira();
  fake.addStart('PAY-1');
  const { tracker, store } = await makeOnFake(t, fake);
  const [start] = await tracker.findStarts();
  assert.ok(start);
  await tracker.acceptStart(start);
  const tooBig = buildStoryRecord({ key: 'PAY-1', knowledgeVersions: { 'profile.md': 'x'.repeat(40_000) } });
  await assert.rejects(store.save(tooBig));
  assert.deepEqual((await tracker.findStarts()).map((entry) => entry.key), ['PAY-1']);
});

test('TC-1801 a story with a saved record is not a start and its property is not read again', async (t) => {
  const fake = new FakeJira();
  fake.addStart('PAY-1');
  const { tracker, store, server } = await makeOnFake(t, fake);
  const [start] = await tracker.findStarts();
  assert.ok(start);
  await tracker.acceptStart(start);
  await store.save(buildStoryRecord({ key: 'PAY-1' }));
  const reads = server.requestsTo('GET', '/rest/api/3/issue/PAY-1/properties/railhand').length;
  assert.deepEqual(await tracker.findStarts(), []);
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-1/properties/railhand').length, reads);
});

test('TC-1801 a start of another person is not returned in local mode, but is in service mode', async (t) => {
  const fake = new FakeJira();
  fake.addStart('PAY-1', 'Other story', 'alex');
  assert.equal((await (await makeOnFake(t, fake)).tracker.findStarts()).length, 0);
  const service = await makeOnFake(t, fake, { mode: 'service' });
  assert.equal((await service.tracker.findStarts())[0]?.owner, 'alex');
});

test('TC-1801 a label from the creation gives the reporter as the owner', async (t) => {
  const { tracker } = await makeModule(
    t,
    [
      fixtureRoute('GET', '/rest/api/3/priority', 'priorities.json'),
      fixtureRoute('POST', '/rest/api/3/search/jql', 'search-new-start.json'),
      { method: 'GET', path: '/rest/api/3/issue/PAY-7/changelog', json: { values: [], isLast: true } },
      notTracked,
    ],
    { mode: 'service' },
  );
  assert.equal((await tracker.findStarts())[0]?.owner, 'alex');
});

test('TC-1802 a poll uses the time zone of the user and reads all pages', async (t) => {
  const { tracker, server } = await makeModule(t, [
    fixtureRoute('GET', '/rest/api/3/myself', 'myself.json'),
    {
      method: 'POST',
      path: '/rest/api/3/search/jql',
      sequence: [{ fixture: `${import.meta.dirname}/fixtures/search-page1.json` }, { fixture: `${import.meta.dirname}/fixtures/search-page2.json` }],
    },
    notTracked,
  ]);
  assert.deepEqual(await tracker.listChanged('2026-10-28T10:00:00Z'), []);
  const searches = server.requestsTo('POST', '/rest/api/3/search/jql');
  assert.equal(searches.length, 2);
  assert.equal((searches[0]?.json as { jql: string }).jql, 'labels = "railhand" AND updated >= "2026-10-28 10:55"');
  assert.equal((searches[1]?.json as { nextPageToken?: string }).nextPageToken, 'page-2-token');
});

test('TC-1802 a failed read of the own user is not kept, the next poll asks Jira again', async (t) => {
  const { tracker, server } = await makeModule(t, [
    { method: 'GET', path: '/rest/api/3/myself', sequence: [{ status: 401, json: { message: 'Unauthorized' } }, { fixture: fixture('myself.json') }] },
    { method: 'POST', path: '/rest/api/3/search/jql', json: { issues: [] } },
    notTracked,
  ]);
  await assert.rejects(tracker.listChanged('2026-10-28T10:00:00Z'));
  assert.deepEqual(await tracker.listChanged('2026-10-28T10:00:00Z'), []);
  assert.equal(server.requestsTo('GET', '/rest/api/3/myself').length, 2);
});

test('TC-1802 the first poll has no time filter', async (t) => {
  const { tracker, server } = await makeModule(t, [fixtureRoute('GET', '/rest/api/3/myself', 'myself.json'), fixtureRoute('POST', '/rest/api/3/search/jql', 'search-page2.json'), notTracked]);
  await tracker.listChanged(undefined);
  assert.equal((server.requestsTo('POST', '/rest/api/3/search/jql')[0]?.json as { jql: string }).jql, 'labels = "railhand" AND issuetype not in subTaskIssueTypes() ORDER BY created ASC');
});

test('TC-1803 in local mode only the issues of the configured user are returned and read in full', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'], assignee: 'jdoe' }).properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'jdoe' });
  fake.addIssue({ key: 'PAY-2', labels: ['railhand'], assignee: 'alex' }).properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'alex' });
  const { tracker, server } = await makeOnFake(t, fake);
  const keys = await tracker.listChanged('2026-10-28T10:00:00Z');
  assert.deepEqual(keys, ['PAY-1']);
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-1').length + server.requestsTo('GET', '/rest/api/3/issue/PAY-2').length, 0);
  for (const key of keys) await tracker.readIssue(key);
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-1').length, 1);
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-2').length, 0);
});

test('TC-1803 a changed sub-task gives the key of its story, and atlassian.userEmail picks the user', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', labels: ['railhand'], assignee: 'jdoe' }).properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'jdoe' });
  fake.addIssue({ key: 'PAY-5', labels: ['railhand'], parent: 'PAY-1' }).properties.set('railhand', { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'CODING', specHash: 'h' });
  const { tracker } = await makeOnFake(t, fake, { config: { userEmail: 'jdoe@yourcompany.example' }, clock: fixedClock('2026-10-28T10:00:00Z') });
  assert.deepEqual(await tracker.listChanged(undefined), ['PAY-1']);
});

test('TC-1803 an unknown userEmail is a permanent error', async (t) => {
  const { tracker } = await makeOnFake(t, new FakeJira(), { config: { userEmail: 'nobody@yourcompany.example' } });
  await assert.rejects(tracker.listChanged(undefined), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('nobody@yourcompany.example'));
});

test('TC-1801 the user who added the label is found on page 2 of the change log', async (t) => {
  const fake = new FakeJira();
  fake.pageSize = 2;
  fake.addStart('PAY-1').changelog = [
    { author: 'jdoe', from: '', to: 'bugfix' },
    { author: 'jdoe', from: 'bugfix', to: 'bugfix urgent' },
    { author: 'alex', from: 'bugfix urgent', to: 'bugfix urgent railhand' },
  ];
  const { tracker } = await makeOnFake(t, fake, { mode: 'service' });
  assert.equal((await tracker.findStarts())[0]?.owner, 'alex');
});
