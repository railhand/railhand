import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

const PROPERTY = 'railhand';
const story = { schemaVersion: 1, kind: 'story', owner: 'jdoe' };
const part = { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'CODING', specHash: 'h' };

const permanent = (error: Error & { kind?: string }): boolean => error.kind === 'permanent';

function fakeWith(value: unknown): FakeJira {
  const fake = new FakeJira();
  fake.addStart('PAY-1').properties.set(PROPERTY, value);
  return fake;
}

test('TC-1804 a property of a newer schemaVersion stops load, findStarts and listChanged with a permanent error', async (t) => {
  const { tracker, store } = await makeOnFake(t, fakeWith({ ...story, schemaVersion: 2 }));
  const named = (error: Error & { kind?: string }): boolean => permanent(error) && error.message.includes('PAY-1') && error.message.includes('2');
  await assert.rejects(store.load('PAY-1'), named);
  await assert.rejects(tracker.findStarts(), named);
  await assert.rejects(tracker.listChanged(undefined), named);
});

test('TC-1804 a property of a story, a part or a link list with a wrong shape is a permanent error and not an untracked issue', async (t) => {
  const { tracker, store } = await makeOnFake(t, fakeWith({ schemaVersion: 1, kind: 'story' }));
  await assert.rejects(store.load('PAY-1'), permanent);
  await assert.rejects(tracker.findStarts(), permanent);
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
