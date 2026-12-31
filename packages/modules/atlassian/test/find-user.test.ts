import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeModule } from './helpers.ts';

const EMAIL = 'jdoe@yourcompany.example';

async function find(t: Parameters<typeof makeModule>[0], users: object[], email = EMAIL): Promise<unknown> {
  const made = await makeModule(t, [{ method: 'GET', path: '/rest/api/3/user/search', json: users }]);
  return made.tracker.findUserByEmail(email);
}

test('TC-1815 findUserByEmail does not accept an app or a customer account, even with the same email', async (t) => {
  assert.equal(await find(t, [{ accountId: 'bot', accountType: 'app', emailAddress: EMAIL }]), undefined);
  assert.equal(await find(t, [{ accountId: 'cust', accountType: 'customer', emailAddress: EMAIL }]), undefined);
});

test('TC-1815 findUserByEmail does not accept an inactive user', async (t) => {
  assert.equal(await find(t, [{ accountId: 'old', accountType: 'atlassian', active: false, emailAddress: EMAIL }]), undefined);
});

test('TC-1815 findUserByEmail does not accept one result with another email', async (t) => {
  assert.equal(await find(t, [{ accountId: 'other', accountType: 'atlassian', emailAddress: 'other@yourcompany.example' }]), undefined);
});

test('TC-1815 findUserByEmail takes the Atlassian user and ignores an app with the same email', async (t) => {
  const users = [{ accountId: 'bot', accountType: 'app', emailAddress: EMAIL }, { accountId: 'acc-1', accountType: 'atlassian', displayName: 'Jane Doe', emailAddress: 'JDOE@yourcompany.example' }];
  assert.deepEqual(await find(t, users), { id: 'acc-1', name: 'Jane Doe', email: 'JDOE@yourcompany.example' });
});

test('TC-1815 findUserByEmail accepts one Atlassian user with a hidden email, but not a hidden app account', async (t) => {
  assert.deepEqual(await find(t, [{ accountId: 'acc-9', accountType: 'atlassian', displayName: 'Hidden Mail' }]), { id: 'acc-9', name: 'Hidden Mail' });
  assert.equal(await find(t, [{ accountId: 'bot', accountType: 'app', displayName: 'Hidden Bot' }]), undefined);
});
