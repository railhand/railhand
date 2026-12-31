import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthUser, SettingsControl, SettingsErrorCode } from '@railhand/core-api';
import { FakeAuthProvider, FakeControlApi } from '@railhand/core-testkit';
import { roleAllows } from '../src/permissions.ts';
import { startHarness, type Harness } from './helpers.ts';
import { FakeSettings, SettingsControlApi, TARGET, VIEW } from './settings-rig.ts';

const SECRET_VALUE = 'secret-value-123';

class GroupAuth extends FakeAuthProvider {
  override readonly user: AuthUser;

  constructor(groups: string[]) {
    super();
    this.user = { id: 'anna', name: 'Anna Example', groups };
  }
}

function errorResult(code: SettingsErrorCode): { ok: false; messages: []; error: { code: SettingsErrorCode; message: string } } {
  return { ok: false, messages: [], error: { code, message: `Message of ${code}` } };
}

async function started(t: Parameters<typeof startHarness>[0], settings = new FakeSettings()): Promise<{ h: Harness; settings: FakeSettings }> {
  const h = await startHarness(t, { control: new SettingsControlApi(settings) });
  await h.login();
  return { h, settings };
}

test('TC-1721 the settings routes give the JSON of the control API', async (t) => {
  const { h, settings } = await started(t);
  const list = await h.api('GET', '/api/settings');
  assert.equal(list.status, 200);
  assert.deepEqual(list.json(), { sections: settings.sections });

  const draft = { name: 'x' };
  const opened = await h.api('POST', '/api/settings/example.a/open', {});
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.json(), { ok: true, view: VIEW, target: TARGET });
  assert.deepEqual(settings.calls.of('open')[0]?.args.slice(0, 1), ['example.a']);

  const ran = await h.api('POST', '/api/settings/example.a/actions/load-statuses', { draft });
  assert.equal(ran.status, 200);
  assert.deepEqual(settings.calls.of('run')[0]?.args.slice(0, 3), ['example.a', 'load-statuses', draft]);

  const generated = await h.api('POST', '/api/settings/example.a/generate', { draft });
  assert.equal(generated.status, 200);
  assert.deepEqual(generated.json(), settings.generated);

  const saved = await h.api('POST', '/api/settings/example.a/save', { draft, fileHash: 'abc123', confirm: true });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json(), settings.saved);
  assert.deepEqual(settings.calls.of('save')[0]?.args.slice(0, 3), ['example.a', draft, 'abc123']);
  assert.equal((settings.calls.of('save')[0]?.args[3] as AuthUser).id, 'local', 'the control API gets the logged-in user');
});

test('TC-1721 a section or action name that does not match the pattern gives 404 and no call', async (t) => {
  const { h, settings } = await started(t);
  const sections = ['Example.A', 'example', 'example.', '.a', '-x.a', 'example.a.b', 'a'.repeat(64) + '.b', 'bad%20name.a'];
  for (const section of sections) {
    assert.equal((await h.api('POST', `/api/settings/${section}/open`, {})).status, 404, section);
    assert.equal((await h.api('POST', `/api/settings/${section}/generate`, { draft: {} })).status, 404, section);
    assert.equal((await h.api('POST', `/api/settings/${section}/save`, { draft: {}, fileHash: 'ab', confirm: true })).status, 404, section);
  }
  for (const action of ['Load', 'load_it', '-x', 'a'.repeat(64), 'load.it']) {
    assert.equal((await h.api('POST', `/api/settings/example.a/actions/${action}`, { draft: {} })).status, 404, action);
  }
  assert.equal((await h.api('POST', '/api/settings/example.a/other', {})).status, 404);
  assert.deepEqual(settings.calls.methods, []);
});

test('TC-1721 the codes of the control API map to the HTTP status', async (t) => {
  const { h, settings } = await started(t);
  const expected: [SettingsErrorCode, number][] = [
    ['unknown-section', 404],
    ['unknown-action', 404],
    ['invalid-draft', 400],
    ['conflict', 409],
    ['save-unavailable', 409],
    ['provider-failed', 200],
    ['provider-timeout', 200],
    ['invalid-view', 200],
    ['foreign-key', 200],
    ['config-invalid', 200],
    ['write-failed', 200],
  ];
  for (const [code, status] of expected) {
    const result = errorResult(code);
    settings.view = result;
    settings.generated = { ok: false, messages: [], error: result.error };
    settings.saved = result;
    const answers = [
      await h.api('POST', '/api/settings/example.a/open', {}),
      await h.api('POST', '/api/settings/example.a/actions/go', { draft: {} }),
      await h.api('POST', '/api/settings/example.a/generate', { draft: {} }),
      await h.api('POST', '/api/settings/example.a/save', { draft: {}, fileHash: 'ab', confirm: true }),
    ];
    for (const answer of answers) {
      assert.equal(answer.status, status, code);
      assert.deepEqual((answer.json().error as { code: string }).code, code);
    }
  }
  settings.generated = { ok: false, messages: [{ level: 'error', text: 'Fix the field' }] };
  const noCode = await h.api('POST', '/api/settings/example.a/generate', { draft: {} });
  assert.equal(noCode.status, 200, 'a failed result without an error code is a normal answer');
});

test('TC-1722 TC-1721 a save without confirm, a bad body and a body of 65 KB are refused before the control API', async (t) => {
  const { h, settings } = await started(t);
  const save = '/api/settings/example.a/save';
  assert.equal((await h.api('POST', save, { draft: {}, fileHash: 'ab' })).status, 400);
  assert.equal((await h.api('POST', save, { draft: {}, fileHash: 'ab', confirm: 'yes' })).status, 400);
  assert.equal((await h.api('POST', save, { draft: {}, fileHash: 'not hex', confirm: true })).status, 400);
  assert.equal((await h.api('POST', save, { draft: {}, confirm: true })).status, 400);
  assert.equal((await h.api('POST', save, { fileHash: 'ab', confirm: true })).status, 400);
  assert.equal((await h.api('POST', save, { draft: [], fileHash: 'ab', confirm: true })).status, 400);
  assert.equal((await h.api('POST', '/api/settings/example.a/generate', {})).status, 400);
  assert.equal((await h.api('POST', '/api/settings/example.a/generate', { draft: 'x' })).status, 400);
  assert.equal((await h.api('POST', '/api/settings/example.a/actions/go', { draft: null })).status, 400);
  assert.equal((await h.api('POST', '/api/settings/example.a/open', { draft: { x: 'y'.repeat(65 * 1024) } })).status, 413);
  assert.equal((await h.api('POST', '/api/settings/example.a/generate', { draft: { x: 'y'.repeat(65 * 1024) } })).status, 413);
  assert.deepEqual(settings.calls.methods, []);
  assert.deepEqual(audits(h), [], 'a request that the server refuses is not audited (AC-1706.5)');
});

test('TC-1721 a settings POST needs the CSRF token and the Origin like every POST', async (t) => {
  const { h, settings } = await started(t);
  assert.equal((await h.api('POST', '/api/settings/example.a/open', {}, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await h.api('POST', '/api/settings/example.a/open', {}, { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await h.api('GET', '/api/settings', undefined, { Cookie: '' })).status, 401);
  assert.equal((await h.api('GET', '/api/settings/example.a/open')).status, 405);
  assert.deepEqual(settings.calls.methods, []);
});

test('TC-1721 a save of a control API without save gives 409 save-unavailable', async (t) => {
  const settings = new FakeSettings();
  const noSave: SettingsControl = { list: settings.list.bind(settings), open: settings.open.bind(settings), run: settings.run.bind(settings), generate: settings.generate.bind(settings) };
  const h = await startHarness(t, { control: new SettingsControlApi(noSave) });
  await h.login();
  const answer = await h.api('POST', '/api/settings/example.a/save', { draft: {}, fileHash: 'ab', confirm: true });
  assert.equal(answer.status, 409);
  assert.equal((answer.json().error as { code: string }).code, 'save-unavailable');
});

test('TC-1721 without settings in the control API the list is empty and the other routes give 404', async (t) => {
  const h = await startHarness(t, { control: new FakeControlApi() });
  await h.login();
  const list = await h.api('GET', '/api/settings');
  assert.equal(list.status, 200);
  assert.deepEqual(list.json(), { sections: [] });
  assert.equal((await h.api('POST', '/api/settings/example.a/open', {})).status, 404);
  assert.equal((await h.api('POST', '/api/settings/example.a/actions/go', { draft: {} })).status, 404);
  assert.equal((await h.api('POST', '/api/settings/example.a/generate', { draft: {} })).status, 404);
  assert.equal((await h.api('POST', '/api/settings/example.a/save', { draft: {}, fileHash: 'ab', confirm: true })).status, 404);
});

test('TC-1721 a control API that throws gives a fixed answer without the detail', async (t) => {
  const settings = new FakeSettings();
  settings.open = () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5'));
  settings.list = () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5'));
  const { h } = await started(t, settings);
  const opened = await h.api('POST', '/api/settings/example.a/open', {});
  assert.equal(opened.status, 502);
  assert.doesNotMatch(opened.text, /ECONNREFUSED/);
  const list = await h.api('GET', '/api/settings');
  assert.equal(list.status, 502);
  assert.doesNotMatch(list.text, /ECONNREFUSED/);
});

function audits(h: Harness): { action: string; ok: boolean; line: string }[] {
  return h.ctx.logs
    .filter((entry) => entry.message === 'audit' && String(entry.fields?.action).startsWith('settings-'))
    .map((entry) => ({ action: String(entry.fields?.action), ok: entry.fields?.ok === true, line: JSON.stringify(entry.fields) }));
}

async function allRoutes(h: Harness): Promise<number[]> {
  const draft = { name: SECRET_VALUE };
  const statuses = [
    (await h.api('GET', '/api/settings')).status,
    (await h.api('POST', '/api/settings/example.a/open', {})).status,
    (await h.api('POST', '/api/settings/example.a/actions/go', { draft })).status,
    (await h.api('POST', '/api/settings/example.a/generate', { draft })).status,
    (await h.api('POST', '/api/settings/example.a/save', { draft, fileHash: 'ab', confirm: true })).status,
  ];
  return statuses;
}

test('TC-1722 a viewer and an operator get 403 on each settings route, with an audit line ok false', async (t) => {
  const roles = { admin: ['orch-admins'], operator: ['orch-ops'] };
  for (const groups of [['other'], ['orch-ops']]) {
    const settings = new FakeSettings();
    const h = await startHarness(t, { control: new SettingsControlApi(settings), auth: new GroupAuth(groups), web: { roles } });
    await h.login();
    assert.deepEqual(await allRoutes(h), [403, 403, 403, 403, 403]);
    assert.deepEqual(settings.calls.methods, [], 'the control API was not called');
    const lines = audits(h);
    assert.equal(lines.length, 5);
    assert.ok(lines.every((line) => !line.ok));
    assert.ok(lines.every((line) => !line.line.includes(SECRET_VALUE)));
  }
  assert.equal(roleAllows('operator', 'settings'), false);
  assert.equal(roleAllows('admin', 'settings'), true);
});

test('TC-1722 an admin, and every user without web.roles, get answers and audit lines without any draft value', async (t) => {
  const roles = { admin: ['orch-admins'], operator: ['orch-ops'] };
  const withRoles = await startHarness(t, { control: new SettingsControlApi(), auth: new GroupAuth(['orch-admins']), web: { roles } });
  const withoutRoles = await startHarness(t, { control: new SettingsControlApi(), auth: new GroupAuth([]) });
  for (const h of [withRoles, withoutRoles]) {
    await h.login();
    assert.deepEqual(await allRoutes(h), [200, 200, 200, 200, 200]);
    const lines = audits(h);
    assert.deepEqual(lines.map((line) => line.action), ['settings-action', 'settings-generate', 'settings-save']);
    assert.ok(lines.every((line) => line.ok));
    for (const line of lines) {
      assert.doesNotMatch(line.line, new RegExp(SECRET_VALUE));
      assert.match(line.line, /example\.a/);
    }
    assert.match(String(audits(h)[0]?.line), /"actionId":"go"/);
  }
});

test('TC-1722 a failed result is audited with ok false and the error code, never the message', async (t) => {
  const settings = new FakeSettings();
  settings.generated = { ok: false, messages: [{ level: 'error', text: `Bad value ${SECRET_VALUE}` }] };
  settings.saved = errorResult('conflict');
  const { h } = await started(t, settings);
  await h.api('POST', '/api/settings/example.a/generate', { draft: { name: SECRET_VALUE } });
  await h.api('POST', '/api/settings/example.a/save', { draft: { name: SECRET_VALUE }, fileHash: 'ab', confirm: true });
  const lines = audits(h);
  assert.deepEqual(lines.map((line) => [line.action, line.ok]), [['settings-generate', false], ['settings-save', false]]);
  assert.match(String(lines[1]?.line), /conflict/);
  assert.ok(lines.every((line) => !line.line.includes(SECRET_VALUE)));
});
