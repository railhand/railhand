import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isOrchError, type AuthProvider, type Notification, type Notifier, type OrchError, type WebUi } from '@railhand/core-api';
import {
  buildNotification,
  describeAuthProviderContract,
  FakeAuthProvider,
  FakeControlApi,
  describeModuleProviderContract,
  describeNotifierContract,
  describeWebUiContract,
  fixedClock,
  testModuleContext,
} from '@railhand/core-testkit';
import { NoneAuthProvider } from '../src/auth-none.ts';
import { WebBlockSchema } from '../src/config.ts';
import provider from '../src/index.ts';
import { isFor, MAX_NOTIFICATIONS, WebNotifier } from '../src/notifier.ts';
import { SessionManager } from '../src/session.ts';
import { WebUiServer } from '../src/web-ui.ts';
import { cookieOf, send } from './helpers.ts';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

describeModuleProviderContract('TC-901 web-ui ModuleProvider', () => provider, { packageDir: PACKAGE_DIR, validConfig: {} });
describeAuthProviderContract('TC-901 none AuthProvider', (): AuthProvider => new NoneAuthProvider());
describeNotifierContract('TC-901 web-ui Notifier', (): Notifier => new WebNotifier(fixedClock('2026-10-28T10:00:00Z')));
describeWebUiContract('TC-901 web-ui WebUi', async (): Promise<WebUi> => {
  const ctx = await testModuleContext({ mode: 'local' });
  return new WebUiServer({ web: WebBlockSchema.parse({ port: 0 }), mode: 'local', clock: ctx.clock, logger: ctx.logger, notifier: new WebNotifier(ctx.clock), isOrchError });
});

test('create gives WebUi, Notifier and AuthProvider none, and check reads the files only', async () => {
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  const instance = await provider.create(provider.configSchema.parse({ web: { port: 0 } }), ctx);
  assert.deepEqual(instance.adapters.map((adapter) => `${adapter.port}:${adapter.id}`), ['WebUi:web-ui', 'Notifier:web-ui', 'AuthProvider:none']);
  const result = await provider.check(instance);
  assert.equal(result.ok, true);
  assert.match(result.message, /127\.0\.0\.1:0/);
});

test('TC-1729 check gives no warning about the login plugin, which the module cannot see', async () => {
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  for (const auth of ['oidc', 'ldap']) {
    const instance = await provider.create(provider.configSchema.parse({ web: { port: 0, auth } }), ctx);
    assert.deepEqual(await provider.check(instance), { ok: true, message: 'The web page will listen on 127.0.0.1:0' }, auth);
  }
});

test('TC-1711 the page asks ctx.isOrchError which error text it may show', async (t) => {
  // A context that trusts every error shows that the module keeps no copy of the check (D-46).
  const context = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  const trusting = { ...context, isOrchError: (value: unknown): value is OrchError => value instanceof Error };
  const instance = await provider.create(provider.configSchema.parse({ web: { port: 0 } }), trusting);
  const server = instance.adapters.find((entry) => entry.port === 'WebUi')?.adapter as WebUiServer;
  const control = new FakeControlApi();
  control.addIssue = () => Promise.reject(new Error('No permission to edit PROJ-1234'));
  await server.start(control, new FakeAuthProvider());
  t.after(() => server.stop());
  const port = server.port ?? 0;
  const host = `127.0.0.1:${String(port)}`;
  const cookie = cookieOf(await send(port, { path: '/', headers: { Host: host } }));
  const status = await send(port, { path: '/api/status', headers: { Host: host, Cookie: cookie } });
  const headers = { Host: host, Cookie: cookie, Origin: `http://${host}`, 'X-CSRF-Token': String(status.json().csrfToken), 'Content-Type': 'application/json' };
  const answer = await send(port, { method: 'POST', path: '/api/issues', headers, body: JSON.stringify({ input: 'PROJ-1234' }) });
  assert.deepEqual(answer.json(), { error: 'No permission to edit PROJ-1234' });
});

test('the notifier keeps the last 100 notifications, newest first, without the report', async () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const notifier = new WebNotifier(clock);
  for (let index = 0; index < 120; index++) {
    await notifier.notify(buildNotification({ title: `Title ${String(index)}`, report: 'secret report text', storyKey: 'PROJ-1' }));
  }
  const list = notifier.list();
  assert.equal(list.length, MAX_NOTIFICATIONS);
  assert.equal(list[0]?.title, 'Title 119');
  assert.equal(list.at(-1)?.title, 'Title 20');
  assert.equal(JSON.stringify(list).includes('secret report text'), false);
  await notifier.notify({ ...buildNotification(), title: 'x'.repeat(1000) } satisfies Notification);
  assert.ok((notifier.list()[0]?.title.length ?? 0) < 400);
});

test('TC-1732 AC-1703.10 isFor matches by id or email and never by display name, and no recipient means everybody', () => {
  const base = { time: 't', kind: 'blocked' as const, title: 'T', action: 'A', where: '' };
  const user = { id: 'u1', name: 'Una', email: 'Una@yourcompany.example', groups: [] };
  assert.equal(isFor({ ...base, recipients: [] }, user), true);
  assert.equal(isFor({ ...base, recipients: [{ id: 'u1', name: 'x' }] }, user), true);
  assert.equal(isFor({ ...base, recipients: [{ id: 'z', name: 'Una' }] }, user), false);
  assert.equal(isFor({ ...base, recipients: [{ id: 'z', name: 'z', email: 'una@yourcompany.example' }] }, user), true);
  assert.equal(isFor({ ...base, recipients: [{ id: 'z', name: 'z' }] }, user), false);
});

test('TC-1703 TC-1712 a session of a user with many groups stays small and an end session cannot come back', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const sessions = new SessionManager({ key: Buffer.from('k'.repeat(32)), clock, hours: 1, secure: false });
  const groups = Array.from({ length: 500 }, (_unused, index) => `group-${String(index)}-${'x'.repeat(90)}`);
  const { session, setCookie } = sessions.create({ id: 'u', name: 'U', groups });
  assert.ok(session.user.groups.length <= 20);
  assert.ok(setCookie.length < 4000);
  const cookie = setCookie.split(';')[0] ?? '';
  assert.equal(sessions.read(cookie)?.sid, session.sid);
  assert.equal(sessions.read('aio_session=garbage'), undefined);
  assert.equal(sessions.read('aio_session=a.b'), undefined);
  assert.equal(sessions.read(undefined), undefined);
  const login = sessions.createLogin({ state: 's' }).split(';')[0] ?? '';
  assert.deepEqual(sessions.readLogin(login), { state: 's' });
  assert.equal(sessions.read(login.replace('aio_login', 'aio_session')), undefined, 'a login cookie is not a session');
  clock.advance(11 * 60 * 1000);
  assert.equal(sessions.readLogin(login), undefined, 'a login cookie ends after 10 minutes');
  sessions.end(session);
  assert.equal(sessions.read(cookie), undefined);
});

test('the real session cookie stays under 4096 bytes for a very long name and email', () => {
  const sessions = new SessionManager({ key: Buffer.from('k'.repeat(32)), clock: fixedClock('2026-10-28T10:00:00Z'), hours: 12, secure: true });
  const groups = Array.from({ length: 20 }, (_unused, index) => `group-${String(index)}-${'x'.repeat(90)}`);
  for (const letter of ['n', '\u20ac']) {
    const user = { id: letter.repeat(900), name: letter.repeat(800), email: letter.repeat(900), groups };
    const { session, setCookie } = sessions.create(user);
    assert.ok(Buffer.byteLength(`Cookie: ${setCookie}`) < 4096, `${String(Buffer.byteLength(setCookie))} bytes`);
    assert.equal(session.user.id.length, 200);
    assert.equal(session.user.name.length, 200);
    assert.equal(session.user.email?.length, 200);
    assert.equal(sessions.read(setCookie.split(';')[0])?.user.name, session.user.name);
  }
});
