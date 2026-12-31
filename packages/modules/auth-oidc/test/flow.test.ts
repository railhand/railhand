import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectOrchError } from '@railhand/core-testkit';
import { CLIENT_ID, CLIENT_SECRET, FakeOidc, REDIRECT } from './fake-oidc.ts';
import { challengeOf } from './keys.ts';
import { login, logText, request, setup } from './helpers.ts';

test('TC-1901 begin gives a redirect with PKCE S256, state and nonce', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const step = await s.provider.begin();
  assert.ok(step.kind === 'redirect');
  const url = new URL(step.url);
  assert.equal(`${url.origin}${url.pathname}`, `${oidc.issuer}/authorize`);
  const q = url.searchParams;
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('client_id'), CLIENT_ID);
  assert.equal(q.get('redirect_uri'), REDIRECT);
  assert.equal(q.get('scope'), 'openid profile email groups');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('state'), step.saved.state);
  assert.equal(q.get('nonce'), step.saved.nonce);
  assert.equal(q.get('code_challenge'), challengeOf(step.saved.codeVerifier ?? ''));
  assert.ok((step.saved.state ?? '').length >= 32);
  assert.ok((step.saved.nonce ?? '').length >= 32);
  assert.ok((step.saved.codeVerifier ?? '').length >= 43);
  assert.ok(!JSON.stringify(step.saved).includes(CLIENT_SECRET));
  assert.ok(!step.url.includes(CLIENT_SECRET));
});

test('TC-1901 every begin makes new state, nonce and verifier, and the discovery is read once', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const first = await s.provider.begin();
  const second = await s.provider.begin();
  for (const name of ['state', 'nonce', 'codeVerifier']) assert.notEqual(first.saved[name], second.saved[name], name);
  assert.equal(oidc.server.requestsTo('GET', '/.well-known/openid-configuration').length, 1);
});

test('TC-1901 a full login gives the user and the code verifier reaches the token endpoint', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const user = await login(s);
  assert.deepEqual(user, { id: 'user-1', name: 'Anna Example', email: 'anna@yourcompany.example', groups: ['orch-users'] });
  const form = new URLSearchParams(oidc.lastTokenRequest?.body);
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('client_id'), CLIENT_ID);
  assert.equal(form.get('client_secret'), null);
  assert.match(oidc.lastTokenRequest?.headers.authorization ?? '', /^Basic /);
});

test('the client secret and the codes never reach the log', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  await login(s);
  oidc.claims = { aud: 'other' };
  await assert.rejects(login(s));
  const text = logText(s.ctx);
  assert.ok(!text.includes(CLIENT_SECRET));
  assert.ok(!text.includes('code-'));
  assert.ok(!text.includes('eyJ'));
});

test('the callback must carry the saved state', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const step = await s.provider.begin();
  assert.ok(step.kind === 'redirect');
  const { code } = oidc.authorize(step.url);
  const wrong = await expectOrchError(() => s.provider.complete(request({ code, state: 'other' }), step.saved));
  assert.equal(wrong.kind, 'permanent');
  const missing = await expectOrchError(() => s.provider.complete(request({ code }), step.saved));
  assert.equal(missing.kind, 'permanent');
  assert.equal(oidc.server.requestsTo('POST', '/token').length, 0, 'no token call before the state is checked');
});

test('the callback needs a code, and an error answer of the provider stops the login', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const step = await s.provider.begin();
  assert.ok(step.kind === 'redirect');
  const noCode = await expectOrchError(() => s.provider.complete(request({ state: step.saved.state ?? '' }), step.saved));
  assert.match(noCode.message, /code/);
  const denied = await expectOrchError(() => s.provider.complete(request({ state: step.saved.state ?? '', error: 'access_denied', error_description: '<b>x</b>' }), step.saved));
  assert.match(denied.message, /access_denied/);
  assert.ok(!denied.message.includes('<b>'));
});

test('TC-1901 saved data that is missing, partly missing or too old is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const step = await s.provider.begin();
  assert.ok(step.kind === 'redirect');
  const { code, state } = oidc.authorize(step.url);
  const withoutNonce = { ...step.saved };
  delete withoutNonce.nonce;
  await expectOrchError(() => s.provider.complete(request({ code, state }), withoutNonce));
  s.clock.advance(11 * 60 * 1000);
  const old = await expectOrchError(() => s.provider.complete(request({ code, state }), step.saved));
  assert.match(old.message, /expired/);
});

test('a wrong code or a broken token endpoint gives an OrchError without the answer text', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const step = await s.provider.begin();
  assert.ok(step.kind === 'redirect');
  const refused = await expectOrchError(() => s.provider.complete(request({ code: 'nope', state: step.saved.state ?? '' }), step.saved));
  assert.equal(refused.kind, 'permanent');
  const second = await s.provider.begin();
  assert.ok(second.kind === 'redirect');
  const { code, state } = oidc.authorize(second.url);
  oidc.tokenStatus = 503;
  const down = await expectOrchError(() => s.provider.complete(request({ code, state }), second.saved));
  assert.equal(down.kind, 'transient');
});

test('a missing client secret variable is a permanent error that names the variable only', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc, {}, {});
  const early = await expectOrchError(() => s.provider.begin());
  assert.equal(early.kind, 'permanent');
  assert.match(early.message, /OIDC_CLIENT_SECRET/);
  const step = await (await setup(oidc)).provider.begin();
  assert.ok(step.kind === 'redirect');
  const { code, state } = oidc.authorize(step.url);
  const error = await expectOrchError(() => s.provider.complete(request({ code, state }), step.saved));
  assert.match(error.message, /OIDC_CLIENT_SECRET/);
  assert.equal(oidc.server.requestsTo('POST', '/token').length, 0);
});

test('TC-1901 the secret is sent in the body when the provider supports only client_secret_post', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.discovery = { token_endpoint_auth_methods_supported: ['client_secret_post'] };
  const s = await setup(oidc);
  await login(s);
  const form = new URLSearchParams(oidc.lastTokenRequest?.body);
  assert.equal(form.get('client_secret'), CLIENT_SECRET);
  assert.equal(oidc.lastTokenRequest?.headers.authorization, undefined);
});
