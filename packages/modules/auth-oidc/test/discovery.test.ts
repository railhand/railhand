import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectOrchError, fixedClock, testModuleContext } from '@railhand/core-testkit';
import { OidcAuthProvider, OidcBlockSchema } from '../src/index.ts';
import { CLIENT_ID, FakeOidc, REDIRECT, SECRET_ENV } from './fake-oidc.ts';
import { login, setup } from './helpers.ts';

test('TC-1901 the discovery issuer must equal oidc.issuer', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.discovery = { issuer: 'https://evil.example' };
  const s = await setup(oidc);
  const error = await expectOrchError(() => s.provider.begin());
  assert.match(error.message, /issuer/);
});

test('a missing endpoint in the discovery document is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
    oidc.discovery = { [field]: undefined };
    const s = await setup(oidc);
    await expectOrchError(() => s.provider.begin());
  }
});

test('an endpoint with plain http on a real host is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.discovery = { token_endpoint: 'http://idp.yourcompany.example/token' };
  const s = await setup(oidc);
  const error = await expectOrchError(() => s.provider.begin());
  assert.match(error.message, /https/);
});

test('TC-1901 a provider that supports PKCE methods without S256 is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.discovery = { code_challenge_methods_supported: ['plain'] };
  const s = await setup(oidc);
  const error = await expectOrchError(() => s.provider.begin());
  assert.match(error.message, /S256/);
});

test('TC-1903 the discovery document is read again after one hour', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  await s.provider.begin();
  s.clock.advance(61 * 60 * 1000);
  await s.provider.begin();
  assert.equal(oidc.server.requestsTo('GET', '/.well-known/openid-configuration').length, 2);
});

test('a trailing slash of the issuer does not break the discovery URL', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.discovery = { issuer: `${oidc.issuer}/` };
  const s = await setup(oidc, { issuer: `${oidc.issuer}/` });
  const step = await s.provider.begin();
  assert.equal(step.kind, 'redirect');
});

test('service mode needs an https issuer', async (t) => {
  const oidc = await FakeOidc.start(t);
  const ctx = await testModuleContext({ moduleId: 'oidc', mode: 'service', secrets: { [SECRET_ENV]: 'x' }, clock: fixedClock('2026-10-28T10:00:00Z') });
  const block = OidcBlockSchema.parse({ issuer: oidc.issuer, clientId: CLIENT_ID, clientSecretEnv: SECRET_ENV, redirectUrl: REDIRECT });
  const provider = new OidcAuthProvider(ctx, block);
  const error = await expectOrchError(() => provider.begin());
  assert.match(error.message, /https/);
  assert.equal(oidc.server.requests.length, 0, 'no request goes to a plain http issuer in service mode');
});

test('service mode refuses a plain http endpoint of the discovery document, also on a loopback host', async () => {
  const ctx = await testModuleContext({ moduleId: 'oidc', mode: 'service', secrets: { [SECRET_ENV]: 'x' } });
  const issuer = 'https://idp.yourcompany.example';
  const good = { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` };
  const block = OidcBlockSchema.parse({ issuer, clientId: CLIENT_ID, clientSecretEnv: SECRET_ENV, redirectUrl: 'https://orch.yourcompany.example/login/callback' });
  for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
    ctx.http.json = <T>() => Promise.resolve({ ...good, [field]: 'http://127.0.0.1:9/endpoint' } as T);
    const error = await expectOrchError(() => new OidcAuthProvider(ctx, block).begin());
    assert.match(error.message, /https/, field);
  }
});

test('TC-1901 redirects of the provider are not followed', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.server.addRoute({ method: 'GET', path: '/moved', status: 302, headers: { location: `${oidc.issuer}/jwks` } });
  oidc.discovery = { jwks_uri: `${oidc.issuer}/moved` };
  const s = await setup(oidc);
  await assert.rejects(login(s));
});
