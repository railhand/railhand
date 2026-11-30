import assert from 'node:assert/strict';
import { test } from 'node:test';
import { priorityRank } from '../src/jira/priority.ts';
import { FakeJira } from './fake-jira.ts';
import { makeModule, makeOnFake } from './helpers.ts';

test('TC-1815 the priority is the position in the Jira list, the sixth is 5', async (t) => {
  const list = [1, 2, 3, 4, 5, 6].map((id) => ({ id: String(id), name: `P${String(id)}` }));
  assert.deepEqual(list.map((entry) => priorityRank(list, entry)), [1, 2, 3, 4, 5, 5]);
  assert.equal(priorityRank(list, undefined), 3);
  assert.equal(priorityRank(list, { id: '99', name: 'Unknown' }), 3);
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker } = await makeOnFake(t, fake);
  assert.equal((await tracker.readIssue('PAY-1')).priority, 4);
});

test('TC-1815 findUserByEmail uses the user search and returns the account ID', async (t) => {
  const { tracker, server } = await makeOnFake(t, new FakeJira());
  assert.deepEqual(await tracker.findUserByEmail('jdoe@yourcompany.example'), { id: 'jdoe', name: 'Jane Doe', email: 'jdoe@yourcompany.example' });
  assert.equal(server.requestsTo('GET', '/rest/api/3/user/search')[0]?.query.query, 'jdoe@yourcompany.example');
});

test('TC-1815 one user without a visible email is accepted and many users without a match are not', async (t) => {
  const one = await makeModule(t, [{ method: 'GET', path: '/rest/api/3/user/search', json: [{ accountId: 'acc-9', displayName: 'Hidden Mail' }] }]);
  assert.deepEqual(await one.tracker.findUserByEmail('hidden@yourcompany.example'), { id: 'acc-9', name: 'Hidden Mail' });
  const many = await makeModule(t, [{ method: 'GET', path: '/rest/api/3/user/search', json: [{ accountId: 'a' }, { accountId: 'b' }] }]);
  assert.equal(await many.tracker.findUserByEmail('x@yourcompany.example'), undefined);
});
