import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectOrchError } from '@railhand/core-testkit';
import { FakeOidc } from './fake-oidc.ts';
import { login, setup } from './helpers.ts';

test('TC-1904 a user without an allowed group gets "Access denied"', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.claims = { groups: ['other'] };
  const s = await setup(oidc, { groups: ['orch-users'] });
  const error = await expectOrchError(() => login(s));
  assert.equal(error.kind, 'permanent');
  assert.equal(error.message, 'Access denied');
});

test('TC-1904 a user with one of the allowed groups gets in, and no groups claim is denied', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc, { groups: ['admins', 'orch-users'] });
  assert.deepEqual((await login(s)).groups, ['orch-users']);
  oidc.claims = { groups: undefined };
  assert.equal((await expectOrchError(() => login(s))).message, 'Access denied');
  oidc.claims = { groups: 'orch-users' };
  assert.deepEqual((await login(s)).groups, ['orch-users']);
  oidc.claims = { groups: { name: 'orch-users' } };
  assert.equal((await expectOrchError(() => login(s))).message, 'Access denied');
  oidc.claims = { groups: ['x', 7, null, 'orch-users'] };
  assert.deepEqual((await login(s)).groups, ['x', 'orch-users']);
});

test('without oidc.groups every authenticated user gets in and groups can be empty', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.claims = { groups: undefined };
  const s = await setup(oidc);
  assert.deepEqual((await login(s)).groups, []);
});

test('TC-1921 the user name falls back to preferred_username, then email, then sub', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  oidc.claims = { name: undefined, preferred_username: 'anna' };
  assert.equal((await login(s)).name, 'anna');
  oidc.claims = { name: undefined };
  assert.equal((await login(s)).name, 'anna@yourcompany.example');
  oidc.claims = { name: undefined, email: undefined };
  const user = await login(s);
  assert.equal(user.name, 'user-1');
  assert.equal(user.email, undefined);
  assert.ok(!('email' in user));
});

test('TC-1921 an e-mail that the provider marks as not verified is not given to the core', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.claims = { email_verified: false };
  const s = await setup(oidc);
  const user = await login(s);
  assert.equal(user.email, undefined);
  assert.equal(user.id, 'user-1');
  oidc.claims = { email_verified: 'true' };
  assert.equal((await login(s)).email, undefined, 'a text is not a boolean true');
  oidc.claims = { email_verified: undefined };
  assert.equal((await login(s)).email, 'anna@yourcompany.example');
});
