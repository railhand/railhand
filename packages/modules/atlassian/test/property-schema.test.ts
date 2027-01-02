import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeJira } from './fake-jira.ts';
import { fixtureRoute, makeModule, makeOnFake } from './helpers.ts';

const PROPERTY = 'railhand';
const story = { schemaVersion: 1, kind: 'story', owner: 'jdoe' };
const part = { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'CODING', specHash: 'h' };

const permanent = (error: Error & { kind?: string }): boolean => error.kind === 'permanent';

function fakeWith(value: unknown): FakeJira {
  const fake = new FakeJira();
  fake.addStart('PAY-1').properties.set(PROPERTY, value);
  return fake;
}

test('TC-1804 a property of a newer schemaVersion stops load with a permanent error that names the issue and the version', async (t) => {
  const { store } = await makeOnFake(t, fakeWith({ ...story, schemaVersion: 2 }));
  const named = (error: Error & { kind?: string }): boolean => permanent(error) && error.message.includes('PAY-1') && error.message.includes('2');
  await assert.rejects(store.load('PAY-1'), named);
});

test('TC-1804 a property of a story, a part or a link list with a wrong shape is a permanent error and not an untracked issue', async (t) => {
  const { store } = await makeOnFake(t, fakeWith({ schemaVersion: 1, kind: 'story' }));
  await assert.rejects(store.load('PAY-1'), permanent);
  for (const wrong of [{ schemaVersion: 1, kind: 'other' }, 'text', { ...part, number: 'one' }, { ...part, storyKey: undefined }, { kind: 'story', owner: 'jdoe' }]) {
    const other = await makeOnFake(t, fakeWith(wrong));
    await assert.rejects(other.store.load('PAY-1'), permanent);
  }
});

test('TC-1804 a property with the current schemaVersion is still read', async (t) => {
  const fake = fakeWith(story);
  fake.addIssue({ key: 'PAY-5', labels: ['railhand'], parent: 'PAY-1' }).properties.set(PROPERTY, part);
  const { tracker } = await makeOnFake(t, fake);
  assert.deepEqual(await tracker.listChanged(undefined), ['PAY-1']);
});

test('TC-1812 the links property of a newer schemaVersion or a wrong shape stops setBlockedBy with a permanent error', async (t) => {
  for (const value of [{ schemaVersion: 2, blockedBy: [] }, { schemaVersion: 1, blockedBy: 'PAY-2' }, 'text']) {
    const fake = fakeWith(story);
    fake.addIssue({ key: 'PAY-2', labels: ['railhand'] });
    fake.issues.get('PAY-1')?.properties.set('railhand-links', value);
    const { tracker, server } = await makeOnFake(t, fake);
    await assert.rejects(tracker.setBlockedBy('PAY-1', ['PAY-2']), permanent);
    assert.equal(server.requestsTo('POST', '/rest/api/3/issueLink').length, 0);
  }
});

const BAD_VALUES: [string, unknown][] = [['a newer schemaVersion', { ...story, schemaVersion: 2 }], ['a wrong shape', { schemaVersion: 1, kind: 'story' }]];

test('TC-1831 findStarts skips an issue with a bad property, warns with the issue and the property, and returns the other starts without a write', async (t) => {
  for (const [name, value] of BAD_VALUES) {
    const fake = fakeWith(value);
    fake.addStart('PAY-2');
    const { tracker, server, ctx } = await makeOnFake(t, fake);
    assert.deepEqual((await tracker.findStarts()).map((start) => start.key), ['PAY-2'], name);
    const warning = ctx.logs.find((entry) => entry.level === 'warn' && entry.fields?.key === 'PAY-1');
    assert.equal(warning?.fields?.property, PROPERTY, name);
    assert.equal(server.requests.filter((request) => request.method !== 'GET' && request.path !== '/rest/api/3/search/jql').length, 0, name);
    assert.deepEqual(fake.issues.get('PAY-1')?.properties.get(PROPERTY), value, name);
  }
});

test('TC-1831 listChanged skips an issue with a bad property and a part of a story with a bad property, and returns the other stories', async (t) => {
  const fake = fakeWith({ ...story, schemaVersion: 2 });
  fake.addIssue({ key: 'PAY-2', labels: ['railhand'], assignee: 'jdoe' }).properties.set(PROPERTY, story);
  fake.addIssue({ key: 'PAY-5', labels: ['railhand'], parent: 'PAY-1' }).properties.set(PROPERTY, part);
  const { tracker, ctx } = await makeOnFake(t, fake);
  assert.deepEqual(await tracker.listChanged(undefined), ['PAY-2']);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn' && entry.fields?.key === 'PAY-1'));
});

test('TC-1831 an error of Jira that is not about the content of a property still stops findStarts', async (t) => {
  const refused = { method: 'GET', path: '/rest/api/3/issue/:key/properties/railhand', status: 400, json: { errorMessages: ['Bad request'] } };
  const { tracker } = await makeModule(t, [
    fixtureRoute('GET', '/rest/api/3/myself', 'myself.json'),
    fixtureRoute('GET', '/rest/api/3/priority', 'priorities.json'),
    fixtureRoute('POST', '/rest/api/3/search/jql', 'search-new-start.json'),
    fixtureRoute('GET', '/rest/api/3/issue/PAY-7/changelog', 'changelog-label-added.json'),
    refused,
  ]);
  await assert.rejects(tracker.findStarts());
});

test('TC-1831 listActive keeps an issue with a bad property, warns with the issue and property, and returns the other active stories', async (t) => {
  const fake = fakeWith({ ...story, schemaVersion: 2 });
  fake.addIssue({ key: 'PAY-2', labels: ['railhand'], assignee: 'jdoe' }).properties.set(PROPERTY, { ...story, record: { state: 'IMPLEMENTING' } });
  const { store, ctx } = await makeOnFake(t, fake);
  assert.deepEqual(await store.listActive(), ['PAY-1', 'PAY-2']);
  const warning = ctx.logs.find((entry) => entry.level === 'warn' && entry.fields?.key === 'PAY-1');
  assert.equal(warning?.fields?.property, PROPERTY);
});

test('TC-383 listActive gives a bad property only of an own issue in local mode, and of every issue in service mode', async (t) => {
  const fake = fakeWith({ ...story, schemaVersion: 2 });
  fake.addIssue({ key: 'PAY-2', labels: ['railhand'], assignee: 'alex' }).properties.set(PROPERTY, { ...story, schemaVersion: 2 });
  const local = await makeOnFake(t, fake);
  assert.deepEqual(await local.store.listActive(), ['PAY-1']);
  const service = await makeOnFake(t, fake, { mode: 'service' });
  assert.deepEqual(await service.store.listActive(), ['PAY-1', 'PAY-2']);
});
