import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOrchError } from '@railhand/core-api';
import { FakeAuthProvider, FakeControlApi, fixedClock, testModuleContext } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { WebBlockSchema } from '../src/config.ts';
import { WebNotifier } from '../src/notifier.ts';
import { WebUiServer } from '../src/web-ui.ts';
import { cookieOf, send, startHarness } from './helpers.ts';

test('TC-1703 a cookie with a changed byte gives 401, a missing cookie too', async (t) => {
  const control = new FakeControlApi();
  const h = await startHarness(t, { control });
  await h.login();
  assert.equal((await h.api('GET', '/api/issues')).status, 200);
  const good = h.cookie;
  const index = good.indexOf('=') + 5;
  const changed = `${good.slice(0, index)}${good[index] === 'A' ? 'B' : 'A'}${good.slice(index + 1)}`;
  h.cookie = changed;
  const answer = await h.api('GET', '/api/issues');
  assert.equal(answer.status, 401);
  assert.equal(answer.text.includes('PROJ'), false);
  h.cookie = '';
  assert.equal((await h.api('GET', '/api/status')).status, 401);
  assert.equal(control.calls.of('listStories').length, 1, 'the control API was called only for the good cookie');
  // The page issues a new session for the method none, also after a bad cookie.
  const page = await send(h.port, { path: '/', headers: { Host: h.host, Cookie: changed } });
  assert.notEqual(cookieOf(page), '');
});

test('TC-1703 a session from another secret and an expired session are refused', async (t) => {
  const first = await startHarness(t, { secret: 'first-secret-first-secret-first-secret' });
  const second = await startHarness(t, { secret: 'other-secret-other-secret-other-secret' });
  await first.login();
  second.cookie = first.cookie;
  assert.equal((await second.api('GET', '/api/status')).status, 401);
  assert.equal((await first.api('GET', '/api/status')).status, 200);
  first.clock.advance(13 * 3600 * 1000);
  assert.equal((await first.api('GET', '/api/status')).status, 401);
});

test('TC-1703 the session cookie is HttpOnly and SameSite=Strict, without Secure in local mode', async (t) => {
  const h = await startHarness(t);
  const page = await send(h.port, { path: '/', headers: { Host: h.host } });
  const line = (page.headers['set-cookie'] ?? [])[0] ?? '';
  assert.match(line, /^aio_session=/);
  assert.match(line, /HttpOnly/);
  assert.match(line, /SameSite=Strict/);
  assert.match(line, /Max-Age=43200/);
  assert.doesNotMatch(line, /Secure/);
});

test('TC-1704 a POST without a CSRF token, with a wrong token or with a wrong Origin gives 403', async (t) => {
  const control = new FakeControlApi();
  const h = await startHarness(t, { control });
  await h.login();
  const body = { input: 'PROJ-5' };
  const noToken = await h.api('POST', '/api/issues', body, { 'X-CSRF-Token': '' });
  assert.equal(noToken.status, 403);
  const wrongToken = await h.api('POST', '/api/issues', body, { 'X-CSRF-Token': `${h.csrf}x` });
  assert.equal(wrongToken.status, 403);
  const wrongOrigin = await h.api('POST', '/api/issues', body, { Origin: 'http://evil.example' });
  assert.equal(wrongOrigin.status, 403);
  const noOrigin = await send(h.port, {
    method: 'POST',
    path: '/api/kill-switch',
    headers: { Host: h.host, Cookie: h.cookie, 'X-CSRF-Token': h.csrf },
    body: '{"on":true}',
  });
  assert.equal(noOrigin.status, 403);
  const otherPort = await h.api('POST', '/api/issues', body, { Origin: 'http://127.0.0.1:1' });
  assert.equal(otherPort.status, 403);
  assert.equal(control.calls.of('addIssue').length, 0);
  assert.equal(control.calls.of('setKillSwitch').length, 0);
  assert.equal((await h.api('POST', '/api/issues', body)).status, 200);
  // A token of another session does not work.
  const other = await startHarness(t);
  await other.login();
  assert.equal((await h.api('POST', '/api/issues', body, { 'X-CSRF-Token': other.csrf })).status, 403);
});

test('TC-1705 a foreign Host header gets 403 without data, localhost is accepted', async (t) => {
  const control = new FakeControlApi();
  const h = await startHarness(t, { control });
  await h.login();
  for (const host of ['evil.example:8787', 'evil.example', `127.0.0.1:${String(h.port + 1)}`]) {
    for (const path of ['/', '/health', '/api/status', '/static/js/app.js']) {
      const answer = await send(h.port, { path, headers: { Host: host, Cookie: h.cookie } });
      assert.equal(answer.status, 403, `${host} ${path}`);
      assert.deepEqual(answer.json(), { error: 'forbidden' });
    }
  }
  assert.equal(control.calls.of('status').length, 1, 'only the login call reached the control API');
  const local = await send(h.port, { path: '/health', headers: { Host: `localhost:${String(h.port)}` } });
  assert.equal(local.status, 200);
});

test('TC-1705 web.host other than 127.0.0.1 in local mode stops the start', async () => {
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  for (const host of ['0.0.0.0', 'localhost', '192.168.1.5', '::1']) {
    const config = provider.configSchema.parse({ web: { host } });
    await assert.rejects(() => provider.create(config, ctx), /web\.host must be 127\.0\.0\.1 in local mode/, host);
    const ui = new WebUiServer({ web: WebBlockSchema.parse({ host, port: 0 }), mode: 'local', clock: ctx.clock, logger: ctx.logger, notifier: new WebNotifier(ctx.clock), isOrchError });
    await assert.rejects(() => ui.start(new FakeControlApi(), new FakeAuthProvider()), /web\.host must be 127\.0\.0\.1/);
  }
  const ok = await provider.create(provider.configSchema.parse({ web: { port: 0 } }), ctx);
  assert.equal(ok.adapters.length, 3);
});

test('TC-1706 service mode with auth none stops the start with a message', async () => {
  const ctx = await testModuleContext({ mode: 'service', moduleId: 'web-ui', secrets: { WEB_SECRET: 'x'.repeat(40) } });
  const config = provider.configSchema.parse({ web: { auth: 'none', publicUrl: 'https://orch.yourcompany.example', sessionSecretEnv: 'WEB_SECRET' } });
  await assert.rejects(() => provider.create(config, ctx), /web\.auth "none" is allowed only in local mode/);
  const web = WebBlockSchema.parse({ auth: 'none', port: 0, publicUrl: 'https://orch.yourcompany.example', sessionSecretEnv: 'WEB_SECRET' });
  const ui = new WebUiServer({ web, mode: 'service', clock: ctx.clock, logger: ctx.logger, notifier: new WebNotifier(ctx.clock), isOrchError, secret: 'x'.repeat(40) });
  await assert.rejects(() => ui.start(new FakeControlApi(), new FakeAuthProvider()), /only in local mode/);
  // A provider "none" with web.auth ldap is refused too.
  const ldap = WebBlockSchema.parse({ auth: 'ldap', port: 0, publicUrl: 'https://orch.yourcompany.example', sessionSecretEnv: 'WEB_SECRET' });
  const second = new WebUiServer({ web: ldap, mode: 'service', clock: ctx.clock, logger: ctx.logger, notifier: new WebNotifier(ctx.clock), isOrchError, secret: 'x'.repeat(40) });
  await assert.rejects(() => second.start(new FakeControlApi(), new FakeAuthProvider()), /only in local mode/);
});

test('TC-1706 service mode needs https publicUrl, a session secret of 32 characters and an env variable', async () => {
  const base = { auth: 'ldap', publicUrl: 'https://orch.yourcompany.example', sessionSecretEnv: 'WEB_SECRET' };
  const strong = await testModuleContext({ mode: 'service', secrets: { WEB_SECRET: 'x'.repeat(40) } });
  const weak = await testModuleContext({ mode: 'service', secrets: { WEB_SECRET: 'short' } });
  const missing = await testModuleContext({ mode: 'service' });
  const make = (extra: object) => provider.configSchema.parse({ web: { ...base, ...extra } });
  assert.equal((await provider.create(make({ host: '0.0.0.0' }), strong)).adapters.length, 3);
  await assert.rejects(() => provider.create(make({ publicUrl: 'http://orch.yourcompany.example' }), strong), /https/);
  await assert.rejects(() => provider.create(make({ publicUrl: undefined }), strong), /publicUrl is required/);
  await assert.rejects(() => provider.create(make({ sessionSecretEnv: undefined }), strong), /sessionSecretEnv is required/);
  await assert.rejects(() => provider.create(make({}), weak), /at least 32 characters/);
  await assert.rejects(() => provider.create(make({}), missing), /WEB_SECRET is not set/);
  assert.equal(provider.configSchema.safeParse({ web: { port: 70000 } }).success, false);
  assert.equal(provider.configSchema.safeParse({ web: { sessionSecretEnv: 'not a name' } }).success, false);
});

test('without the web block no adapter is made and no server starts', async () => {
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  const instance = await provider.create(provider.configSchema.parse({}), ctx);
  assert.deepEqual(instance.adapters, []);
  assert.deepEqual(await provider.check(instance), { ok: true, message: 'The web block is not set, so no web page starts' });
});

test('stop closes the server and start cannot run twice', async () => {
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  const ui = new WebUiServer({ web: WebBlockSchema.parse({ port: 0 }), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), logger: ctx.logger, notifier: new WebNotifier(ctx.clock), isOrchError });
  const first = await ui.start(new FakeControlApi(), new FakeAuthProvider());
  assert.match(first.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  await assert.rejects(() => ui.start(new FakeControlApi(), new FakeAuthProvider()), /already running/);
  await ui.stop();
  await ui.stop();
  assert.equal(ui.port, undefined);
  await assert.rejects(() => fetch(first.url));
});

test('TC-1706 the port in use gives an error', async (t) => {
  const h = await startHarness(t);
  const ctx = await testModuleContext({ mode: 'local' });
  const ui = new WebUiServer({ web: WebBlockSchema.parse({ port: h.port }), mode: 'local', clock: ctx.clock, logger: ctx.logger, notifier: new WebNotifier(ctx.clock), isOrchError });
  await assert.rejects(() => ui.start(new FakeControlApi(), new FakeAuthProvider()), /EADDRINUSE/);
});

test('TC-1706 a start that the config does not allow gives an error with a kind', async () => {
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  const instance = await provider.create(provider.configSchema.parse({ web: { port: 0, auth: 'ldap' } }), ctx);
  const server = instance.adapters.find((entry) => entry.port === 'WebUi')?.adapter as WebUiServer;
  await assert.rejects(
    () => server.start(new FakeControlApi(), new FakeAuthProvider()),
    (error: Error & { kind?: string; system?: string }) => error.kind === 'permanent' && error.system === 'web-ui' && error.message.includes('web.auth'),
  );
});

test('TC-1706 a second start and a port in use through the provider give an OrchError of kind permanent', async (t) => {
  const used = await startHarness(t);
  const ctx = await testModuleContext({ mode: 'local', moduleId: 'web-ui' });
  const serverOf = async (port: number): Promise<WebUiServer> => {
    const instance = await provider.create(provider.configSchema.parse({ web: { port } }), ctx);
    return instance.adapters.find((entry) => entry.port === 'WebUi')?.adapter as WebUiServer;
  };
  const isPermanent = (pattern: RegExp) => (error: unknown) =>
    isOrchError(error) && error.kind === 'permanent' && error.system === 'web-ui' && pattern.test(error.message);

  const server = await serverOf(0);
  await server.start(new FakeControlApi(), new FakeAuthProvider());
  t.after(() => server.stop());
  await assert.rejects(() => server.start(new FakeControlApi(), new FakeAuthProvider()), isPermanent(/already running/));

  const busy = await serverOf(used.port);
  await assert.rejects(() => busy.start(new FakeControlApi(), new FakeAuthProvider()), isPermanent(/EADDRINUSE/));
});
