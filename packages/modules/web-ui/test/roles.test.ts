import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthUser } from '@railhand/core-api';
import { FakeAuthProvider } from '@railhand/core-testkit';
import { WebBlockSchema } from '../src/config.ts';
import { roleOf, roleAllows } from '../src/permissions.ts';
import { startHarness } from './helpers.ts';

class GroupAuth extends FakeAuthProvider {
  override readonly user: AuthUser;

  constructor(groups: string[]) {
    super();
    this.user = { id: 'anna', name: 'Anna Example', groups };
  }
}

test('TC-1712 without web.roles each logged-in user is an admin, with the roles the groups decide', () => {
  assert.equal(roleOf(['x'], undefined), 'admin');
  const roles = { admin: ['orch-admins'], operator: ['orch-ops'] };
  assert.equal(roleOf(['orch-admins', 'orch-ops'], roles), 'admin');
  assert.equal(roleOf(['orch-ops'], roles), 'operator');
  assert.equal(roleOf(['other'], roles), 'viewer');
  assert.equal(roleOf([], roles), 'viewer');
  assert.equal(roleAllows('viewer', 'issue-cancel'), false);
  assert.equal(roleAllows('operator', 'issue-cancel'), true);
  assert.equal(roleAllows('operator', 'kill-switch-on'), false);
  assert.equal(roleAllows('admin', 'kill-switch-off'), true);
  assert.throws(() => WebBlockSchema.parse({ roles: { admin: [''] } }));
  assert.throws(() => WebBlockSchema.parse({ roles: { boss: ['x'] } }));
});

test('TC-1712 a viewer can read but not change, an operator cannot use the kill switch, and each refusal is in the audit log', async (t) => {
  const roles = { admin: ['orch-admins'], operator: ['orch-ops'] };
  const viewer = await startHarness(t, { auth: new GroupAuth(['other']), web: { roles } });
  await viewer.login();
  assert.equal((await viewer.api('GET', '/api/issues')).status, 200);
  assert.equal((await viewer.api('GET', '/api/status')).json().role, 'viewer');
  assert.equal((await viewer.api('POST', '/api/issues/PROJ-1/cancel', {})).status, 403);
  assert.equal((await viewer.api('POST', '/api/issues', { input: 'PROJ-1' })).status, 403);
  assert.equal(viewer.control.calls.of('act').length, 0, 'the control API was not called');
  const refused = viewer.ctx.logs.filter((entry) => entry.message === 'audit' && entry.fields?.ok === false).map((entry) => String(entry.fields?.action));
  assert.deepEqual(refused, ['issue-cancel', 'add-issue']);

  const operator = await startHarness(t, { auth: new GroupAuth(['orch-ops']), web: { roles } });
  await operator.login();
  assert.equal((await operator.api('POST', '/api/issues/PROJ-1/check', {})).status, 200);
  assert.equal((await operator.api('POST', '/api/kill-switch', { on: true })).status, 403);

  const admin = await startHarness(t, { auth: new GroupAuth(['orch-admins']), web: { roles } });
  await admin.login();
  assert.equal((await admin.api('POST', '/api/kill-switch', { on: true })).status, 200);
});

test('TC-1712 without web.roles every logged-in user can change, as before', async (t) => {
  const h = await startHarness(t, { auth: new GroupAuth([]) });
  await h.login();
  assert.equal((await h.api('POST', '/api/kill-switch', { on: true })).status, 200);
  assert.equal((await h.api('GET', '/api/status')).json().role, 'admin');
});

test('TC-1712 the role is found when the role group is far down the list or has a long name', async (t) => {
  const roles = { admin: [`orch-admins-${'x'.repeat(120)}`, 'orch-admins'], operator: ['orch-ops'] };
  const others = Array.from({ length: 24 }, (_unused, index) => `group-${String(index)}`);
  for (const [groups, role] of [
    [[...others, 'orch-admins'], 'admin'],
    [[roles.admin[0] ?? ''], 'admin'],
    [[...others, 'orch-ops'], 'operator'],
    [['orch-ops', ...others, 'orch-admins'], 'admin'],
    [others, 'viewer'],
  ] as const) {
    const h = await startHarness(t, { auth: new GroupAuth([...groups]), web: { roles } });
    await h.login();
    assert.equal((await h.api('GET', '/api/status')).json().role, role, `${String(groups.length)} groups`);
    assert.equal((await h.api('POST', '/api/kill-switch', { on: true })).status, role === 'admin' ? 200 : 403);
  }
});
