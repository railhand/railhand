import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoneAuthProvider } from '../src/auth-none.ts';
import { BrokenFormAuth, BrokenRedirectAuth, FormAuth, LEAK_TEXT, RedirectAuth } from './fake-auth.ts';
import { cookieOf, send, startHarness, type Answer, type Harness } from './helpers.ts';

function cookieValue(answer: Answer, name: string): string {
  const line = (answer.headers['set-cookie'] ?? []).find((entry) => entry.startsWith(`${name}=`)) ?? '';
  return line.split(';')[0] ?? '';
}

function formLogin(h: Harness, cookie: string, fields: string, origin = h.origin): Promise<Answer> {
  return send(h.port, {
    method: 'POST',
    path: '/login',
    headers: { Host: h.host, Origin: origin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: fields,
  });
}

test('TC-1703 TC-1704 service mode: the page sends the browser to the login, and the form login works', async (t) => {
  const auth = new FormAuth();
  const h = await startHarness(t, { mode: 'service', auth });
  const page = await send(h.port, { path: '/', headers: { Host: h.host } });
  assert.equal(page.status, 302);
  assert.equal(page.headers.location, '/login');
  assert.equal((await send(h.port, { path: '/api/status', headers: { Host: h.host } })).status, 401);

  const form = await send(h.port, { path: '/login', headers: { Host: h.host } });
  assert.equal(form.status, 200);
  assert.match(form.text, /User &lt;name&gt;/, 'labels are escaped');
  assert.match(form.text, /type="password"/);
  assert.doesNotMatch(form.text, /<script/);
  const loginCookie = cookieValue(form, '__Host-aio_login');
  assert.match((form.headers['set-cookie'] ?? [])[0] ?? '', /SameSite=Lax/);

  const wrongOrigin = await formLogin(h, loginCookie, 'username=anna&password=secret-pw', 'https://evil.example');
  assert.equal(wrongOrigin.status, 403);
  const bad = await formLogin(h, loginCookie, 'username=anna&password=wrong');
  assert.equal(bad.status, 401);
  assert.match(bad.text, /Wrong user name or password/);
  assert.equal(h.ctx.logs.some((entry) => JSON.stringify(entry).includes('wrong')), false, 'the password is not logged');
  const noCookie = await formLogin(h, '', 'username=anna&password=secret-pw');
  assert.equal(noCookie.status, 400);

  const good = await formLogin(h, loginCookie, 'username=anna&password=secret-pw');
  assert.equal(good.status, 302);
  assert.equal(good.headers.location, '/');
  const sessionLine = (good.headers['set-cookie'] ?? []).find((entry) => entry.startsWith('__Host-aio_session=')) ?? '';
  assert.match(sessionLine, /HttpOnly/);
  assert.match(sessionLine, /Secure/);
  assert.match(sessionLine, /SameSite=Strict/);
  assert.match(sessionLine, /Path=\//);
  assert.doesNotMatch(sessionLine, /Domain/);
  assert.equal(good.headers['strict-transport-security'], 'max-age=31536000');

  h.cookie = cookieOf(good);
  const status = await h.api('GET', '/api/status');
  assert.equal(status.status, 200);
  assert.deepEqual((status.json().user as { name: string }).name, 'Anna Example');
  assert.equal(status.json().local, false);
  h.csrf = String(status.json().csrfToken);
  assert.equal((await h.api('POST', '/api/issues', { input: 'PROJ-3' })).status, 200);
  assert.equal(h.control.calls.of('addIssue')[0]?.args[1] && (h.control.calls.of('addIssue')[0]?.args[1] as { id: string }).id, 'anna');

  const out = await h.api('POST', '/logout');
  assert.equal(out.status, 200);
  assert.match((out.headers['set-cookie'] ?? [])[0] ?? '', /Max-Age=0/);
  assert.equal((await h.api('GET', '/api/status')).status, 401, 'the old cookie does not work after logout');
});

test('service mode: the redirect login keeps the state and ends with a page that moves on', async (t) => {
  const h = await startHarness(t, { mode: 'service', auth: new RedirectAuth(), web: { auth: 'oidc' } });
  const start = await send(h.port, { path: '/login', headers: { Host: h.host } });
  assert.equal(start.status, 302);
  assert.match(String(start.headers.location), /^https:\/\/idp\.yourcompany\.example\/authorize/);
  const loginCookie = cookieValue(start, '__Host-aio_login');

  const without = await send(h.port, { path: '/login/callback?code=good&state=s-1', headers: { Host: h.host } });
  assert.equal(without.status, 400);
  const denied = await send(h.port, { path: '/login/callback?code=bad&state=s-1', headers: { Host: h.host, Cookie: loginCookie } });
  assert.equal(denied.status, 403);
  assert.match(denied.text, /Access denied/);

  const done = await send(h.port, { path: '/login/callback?code=good&state=s-1', headers: { Host: h.host, Cookie: loginCookie } });
  assert.equal(done.status, 200);
  assert.match(done.text, /http-equiv="refresh"/);
  h.cookie = cookieOf(done);
  assert.equal((await h.api('GET', '/api/status')).status, 200);
  assert.equal((await send(h.port, { path: '/nothing/else', headers: { Host: h.host } })).status, 404);
  assert.equal((await send(h.port, { method: 'POST', path: '/login/callback', headers: { Host: h.host, Origin: h.origin } })).status, 404);
});

test('TC-1706 TC-1711 service mode: a Host header other than the public URL is refused, and a story file path is refused', async (t) => {
  const h = await startHarness(t, { mode: 'service', auth: new FormAuth() });
  assert.equal((await send(h.port, { path: '/health', headers: { Host: '127.0.0.1' } })).status, 403);
  assert.equal((await send(h.port, { path: '/health', headers: { Host: h.host } })).status, 200);
  const login = await formLogin(h, cookieValue(await send(h.port, { path: '/login', headers: { Host: h.host } }), '__Host-aio_login'), 'username=anna&password=secret-pw');
  h.cookie = cookieOf(login);
  h.csrf = String((await h.api('GET', '/api/status')).json().csrfToken);
  for (const input of ['/etc/passwd', '~/story.md', './story.md', 'C:\\story.md', 'a\\b', 'file:///etc/passwd']) {
    const answer = await h.api('POST', '/api/issues', { input });
    assert.equal(answer.status, 400, input);
    assert.match(String(answer.json().error), /only in local mode/);
  }
  assert.equal(h.control.calls.of('addIssue').length, 0);
  assert.equal((await h.api('POST', '/api/issues', { input: 'https://github.yourcompany.example/org/repo/pull/5' })).status, 200);
});

test('TC-1732 the log path of a failure and the paths of notifications are sent in local mode only', async (t) => {
  for (const mode of ['local', 'service'] as const) {
    const h = await startHarness(t, mode === 'local' ? {} : { mode, auth: new FormAuth() });
    h.control.getFailure = (id) => Promise.resolve({ id, time: 'x', step: 's', what: 'error', kind: 'permanent', message: 'm', attempt: 1, status: 'blocked', logExcerpt: '', logPath: '/home/me/run.log', history: [] });
    await h.notifier.notify({ kind: 'blocked', title: 'T', action: 'A', where: '/home/me/story.md', recipients: [] });
    await h.notifier.notify({ kind: 'pr-ready', title: 'U', action: 'B', where: 'https://github.yourcompany.example/o/r/pull/1', recipients: [{ id: 'someone', name: 'Someone' }] });
    if (mode === 'local') await h.login();
    else {
      const form = await send(h.port, { path: '/login', headers: { Host: h.host } });
      const login = await formLogin(h, cookieValue(form, '__Host-aio_login'), 'username=anna&password=secret-pw');
      h.cookie = cookieOf(login);
    }
    const failure = (await h.api('GET', '/api/failures/f-1')).json();
    assert.equal('logPath' in failure, mode === 'local');
    const notes = (await h.api('GET', '/api/status')).json().notifications as { where: string; title: string }[];
    assert.deepEqual(notes.map((note) => note.title), mode === 'local' ? ['U', 'T'] : ['T'], 'in service mode a notification for another person is not shown');
    assert.equal(notes.find((note) => note.title === 'T')?.where, mode === 'local' ? '/home/me/story.md' : '');
  }
});

/** One notification for each kind of recipient list: the local user, other people and nobody. */
async function notifyEveryone(h: Harness): Promise<void> {
  const url = 'https://github.yourcompany.example/o/r/pull/1';
  const lists = {
    own: [{ id: 'local', name: 'Local user' }],
    anna: [{ id: 'jira-7', name: 'Anna Example', email: 'anna@yourcompany.example' }],
    other: [{ id: 'jdoe', name: 'Local user', email: 'jdoe@yourcompany.example' }],
    nobody: [],
  };
  for (const [title, recipients] of Object.entries(lists)) {
    await h.notifier.notify({ kind: 'pr-ready', title, action: 'A', where: url, recipients });
  }
}

async function shownNotifications(h: Harness): Promise<Record<string, unknown>[]> {
  return (await h.api('GET', '/api/status')).json().notifications as Record<string, unknown>[];
}

test('TC-1735 AC-1703.10 local mode with the login none shows the notifications of everybody', async (t) => {
  const h = await startHarness(t, { auth: new NoneAuthProvider() });
  await notifyEveryone(h);
  await h.login();
  const notes = await shownNotifications(h);
  assert.deepEqual(notes.map((note) => note.title), ['nobody', 'other', 'anna', 'own']);
  assert.equal(notes.some((note) => 'recipients' in note), false, 'the page gets no addresses of other people');
});

test('TC-1736 AC-1703.10 local mode with a login method shows only the notifications for the user or for nobody', async (t) => {
  const h = await startHarness(t, { auth: new FormAuth(), web: { auth: 'ldap' } });
  await notifyEveryone(h);
  const form = await send(h.port, { path: '/login', headers: { Host: h.host } });
  h.cookie = cookieOf(await formLogin(h, cookieValue(form, 'aio_login'), 'username=anna&password=secret-pw'));
  assert.deepEqual((await shownNotifications(h)).map((note) => note.title), ['nobody', 'anna']);
});

test('a login error that is not an OrchError is not shown to the user, but it is logged', async (t) => {
  const form = await startHarness(t, { mode: 'service', auth: new BrokenFormAuth() });
  const page = await send(form.port, { path: '/login', headers: { Host: form.host } });
  const bad = await formLogin(form, cookieValue(page, '__Host-aio_login'), 'username=anna&password=secret-pw');
  assert.equal(bad.status, 401);
  assert.match(bad.text, /The login failed/);
  assert.doesNotMatch(bad.text, /ECONNREFUSED/);
  assert.ok(form.ctx.logs.some((entry) => JSON.stringify(entry.fields).includes(LEAK_TEXT)), 'the real text is in the log');

  const redirect = await startHarness(t, { mode: 'service', auth: new BrokenRedirectAuth(), web: { auth: 'oidc' } });
  const start = await send(redirect.port, { path: '/login', headers: { Host: redirect.host } });
  const denied = await send(redirect.port, {
    path: '/login/callback?code=good&state=s-1',
    headers: { Host: redirect.host, Cookie: cookieValue(start, '__Host-aio_login') },
  });
  assert.equal(denied.status, 403);
  assert.match(denied.text, /The login failed/);
  assert.doesNotMatch(denied.text, /ECONNREFUSED/);
  assert.ok(redirect.ctx.logs.some((entry) => JSON.stringify(entry.fields).includes(LEAK_TEXT)), 'the real text is in the log');
});

test('TC-1702 the login form page lets the browser send its Origin with the form, and the callback page does not', async (t) => {
  // With `Referrer-Policy: no-referrer` a browser sends `Origin: null` with a form POST. No Node client shows this.
  const meta = /<meta name="referrer" content="same-origin">/;
  const h = await startHarness(t, { mode: 'service', auth: new FormAuth() });
  const form = await send(h.port, { path: '/login', headers: { Host: h.host } });
  assert.match(form.text, meta);
  assert.equal(form.headers['referrer-policy'], 'no-referrer', 'the header stays as AC-1701.3 says');
  const bad = await formLogin(h, cookieValue(form, '__Host-aio_login'), 'username=anna&password=wrong');
  assert.equal(bad.status, 401);
  assert.match(bad.text, meta, 'also the form after a failed login');

  const redirect = await startHarness(t, { mode: 'service', auth: new RedirectAuth(), web: { auth: 'oidc' } });
  const start = await send(redirect.port, { path: '/login', headers: { Host: redirect.host } });
  const done = await send(redirect.port, {
    path: '/login/callback?code=good&state=s-1',
    headers: { Host: redirect.host, Cookie: cookieValue(start, '__Host-aio_login') },
  });
  assert.equal(done.status, 200);
  assert.doesNotMatch(done.text, /name="referrer"/, 'the callback URL has the code, so no page address is sent from here');
});
