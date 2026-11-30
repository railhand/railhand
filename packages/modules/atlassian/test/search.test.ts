import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStoryRecord } from '@railhand/core-testkit';
import { jqlText } from '../src/jira/search.ts';
import { FakeJira } from './fake-jira.ts';
import { fixtureRoute, makeModule, makeOnFake } from './helpers.ts';

const endless = { method: 'POST', path: '/rest/api/3/search/jql', reply: () => ({ status: 200, json: { issues: [], nextPageToken: 'more', isLast: false } }) };
const myself = fixtureRoute('GET', '/rest/api/3/myself', 'myself.json');

const transient = (error: Error & { kind?: string }): boolean => error.kind === 'transient' && error.message.includes('2000');
const permanent = (error: Error & { kind?: string }): boolean => error.kind === 'permanent';

test('jqlText escapes quotes and backslashes', () => {
  assert.equal(jqlText('plain'), '"plain"');
  assert.equal(jqlText('a"b'), '"a\\"b"');
  assert.equal(jqlText('a\\b'), '"a\\\\b"');
  assert.equal(jqlText('\\"'), '"\\\\\\""');
});

test('TC-1802 a poll that reaches the page limit is a transient error, so the poll time does not move on', async (t) => {
  const { tracker, server } = await makeModule(t, [myself, endless]);
  await assert.rejects(tracker.listChanged('2026-10-28T10:00:00Z'), transient);
  assert.equal(server.requestsTo('POST', '/rest/api/3/search/jql').length, 20);
});

test('TC-1804 listActive that reaches the page limit is a transient error and not a short list', async (t) => {
  const { store } = await makeModule(t, [endless]);
  await assert.rejects(store.listActive(), transient);
});

test('TC-1801 findStarts that reaches the page limit logs a warning and still returns the starts it found', async (t) => {
  const { tracker, ctx } = await makeModule(t, [myself, endless]);
  assert.deepEqual(await tracker.findStarts(), []);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn'));
});

test('TC-1802 a since time that is not a date is a permanent error and not a RangeError', async (t) => {
  const { tracker, server } = await makeOnFake(t, new FakeJira());
  await assert.rejects(tracker.listChanged('yesterday'), (error: Error & { kind?: string }) => permanent(error) && error.message.includes('yesterday'));
  assert.equal(server.requestsTo('POST', '/rest/api/3/search/jql').length, 0);
});

test('TC-1804 listActive does not read the property of a sub-task again', async (t) => {
  const fake = new FakeJira();
  const { store, server } = await makeOnFake(t, fake);
  await store.save(buildStoryRecord({ key: 'PAY-1', state: 'IMPLEMENTING' }));
  fake.addIssue({ key: 'PAY-5', labels: ['railhand'], parent: 'PAY-1' }).properties.set('railhand', { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'CODING', specHash: 'h' });
  assert.deepEqual(await store.listActive(), ['PAY-1']);
  assert.deepEqual(await store.listActive(), ['PAY-1']);
  assert.equal(server.requestsTo('GET', '/rest/api/3/issue/PAY-5/properties/railhand').length, 1);
});
