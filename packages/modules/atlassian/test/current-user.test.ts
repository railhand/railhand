import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

test('TC-1821 currentUser is the user of the credentials when atlassian.userEmail is not set', async (t) => {
  const { tracker, server } = await makeOnFake(t, new FakeJira());
  assert.deepEqual(await tracker.currentUser?.(), { id: 'jdoe', name: 'Jane Doe', email: 'jdoe@yourcompany.example' });
  assert.equal(server.requestsTo('GET', '/rest/api/3/user/search').length, 0);
});

test('TC-1821 currentUser is the user that the search finds for atlassian.userEmail', async (t) => {
  const { tracker, server } = await makeOnFake(t, new FakeJira(), { config: { userEmail: 'jdoe@yourcompany.example' } });
  assert.equal((await tracker.currentUser?.())?.id, 'jdoe');
  assert.equal(server.requestsTo('GET', '/rest/api/3/user/search')[0]?.query.query, 'jdoe@yourcompany.example');
});

test('TC-1821 an unknown atlassian.userEmail is a permanent error that names the key', async (t) => {
  const { tracker } = await makeOnFake(t, new FakeJira(), { config: { userEmail: 'nobody@yourcompany.example' } });
  await assert.rejects(async () => tracker.currentUser?.(), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('atlassian.userEmail'));
});
