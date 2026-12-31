import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { describeAuthProviderContract, describeModuleProviderContract, fixedClock, testModuleContext } from '@railhand/core-testkit';
import provider, { OidcAuthProvider, OidcBlockSchema } from '../src/index.ts';
import { CLIENT_ID, CLIENT_SECRET, FakeOidc, REDIRECT, SECRET_ENV } from './fake-oidc.ts';
import { setup } from './helpers.ts';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const VALID = { oidc: { issuer: 'https://idp.yourcompany.example', clientId: CLIENT_ID, clientSecretEnv: SECRET_ENV, redirectUrl: 'https://orch.yourcompany.example/login/callback' } };

const oidcPromise = FakeOidc.start();
after(async () => {
  await (await oidcPromise).server.close();
});

describeModuleProviderContract('TC-1909 oidc module provider contract', () => provider, { packageDir, validConfig: VALID });
describeAuthProviderContract('TC-1909 oidc auth provider contract', async () => (await setup(await oidcPromise)).provider);

describe('config', () => {
  test('the defaults: scopes and no group filter', () => {
    const block = OidcBlockSchema.parse(VALID.oidc);
    assert.deepEqual(block.scopes, ['openid', 'profile', 'email', 'groups']);
    assert.deepEqual(block.groups, []);
  });

  test('scopes must include openid, unknown keys and plain secrets are refused', () => {
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, scopes: ['profile'] }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, clientSecret: 'x' }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, clientSecretEnv: 'not an env name' }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, clientSecretEnv: CLIENT_SECRET }).success, false);
  });

  test('the issuer and the redirect URL must be https, plain http only for a loopback host', () => {
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, issuer: 'http://idp.yourcompany.example' }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, redirectUrl: 'http://orch.yourcompany.example/login/callback' }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, issuer: 'not a url' }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, issuer: 'http://127.0.0.1:9000' }).success, true);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, issuer: 'https://idp.yourcompany.example/tenant?x=1' }).success, false);
    assert.equal(OidcBlockSchema.safeParse({ ...VALID.oidc, redirectUrl: 'https://orch.yourcompany.example/login/callback?x=1' }).success, false);
  });

  test('the module schema needs no block (an unused plugin) and rejects unknown keys', () => {
    assert.deepEqual(provider.configSchema.parse({}), {});
    assert.equal(provider.configSchema.safeParse({ oidc: VALID.oidc, extra: 1 }).success, false);
  });
});

describe('create and check', () => {
  test('create gives one AuthProvider with id oidc and kind redirect', async () => {
    const ctx = await testModuleContext({ moduleId: 'oidc' });
    const instance = await provider.create(provider.configSchema.parse(VALID), ctx);
    assert.equal(instance.adapters.length, 1);
    const entry = instance.adapters[0];
    assert.ok(entry);
    assert.equal(entry.port, 'AuthProvider');
    assert.equal(entry.id, 'oidc');
    assert.ok(entry.adapter instanceof OidcAuthProvider);
    assert.equal(entry.adapter.kind, 'redirect');
  });

  test('without a block create gives no adapter and check passes with a note', async () => {
    const ctx = await testModuleContext({ moduleId: 'oidc' });
    const instance = await provider.create({}, ctx);
    assert.equal(instance.adapters.length, 0);
    const result = await provider.check(instance);
    assert.equal(result.ok, true);
    assert.match(result.message, /not configured/);
  });

  test('TC-1922 check reads the discovery, the keys and the secret name, and writes nothing', async (t) => {
    const oidc = await FakeOidc.start(t);
    const s = await setup(oidc);
    const result = await provider.check({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: s.provider }] });
    assert.equal(result.ok, true, result.message);
    assert.deepEqual(oidc.server.requests.map((r) => r.method), ['GET', 'GET']);
    assert.ok(!result.message.includes(CLIENT_SECRET));
  });

  test('TC-1922 check fails when the secret variable is empty, and the message names only the variable', async (t) => {
    const oidc = await FakeOidc.start(t);
    const s = await setup(oidc, {}, {});
    const result = await provider.check({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: s.provider }] });
    assert.equal(result.ok, false);
    assert.match(result.message, /OIDC_CLIENT_SECRET/);
  });

  test('TC-1922 check fails when the provider does not answer or has no usable signing key', async (t) => {
    const oidc = await FakeOidc.start(t);
    oidc.published = [];
    const s = await setup(oidc);
    const result = await provider.check({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: s.provider }] });
    assert.equal(result.ok, false);
    assert.match(result.message, /key/);
    const ctx = await testModuleContext({ moduleId: 'oidc', secrets: { [SECRET_ENV]: 'x' }, clock: fixedClock('2026-10-28T10:00:00Z') });
    const down = new OidcAuthProvider(ctx, OidcBlockSchema.parse({ issuer: 'http://127.0.0.1:1', clientId: CLIENT_ID, clientSecretEnv: SECRET_ENV, redirectUrl: REDIRECT }));
    assert.equal((await provider.check({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: down }] })).ok, false);
  });

  test('TC-1922 check warns when the redirect URL does not end with /login/callback or scopes are not listed', async (t) => {
    const oidc = await FakeOidc.start(t);
    oidc.discovery = { scopes_supported: ['openid', 'email'] };
    const s = await setup(oidc, { redirectUrl: 'http://127.0.0.1:8787/other' });
    const result = await provider.check({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: s.provider }] });
    assert.equal(result.ok, true);
    const text = (result.warnings ?? []).join('\n');
    assert.match(text, /login\/callback/);
    assert.match(text, /groups/);
  });

  test('TC-1922 check fails when the provider does not support the code flow or a usable algorithm', async (t) => {
    const oidc = await FakeOidc.start(t);
    const run = async (extra: Record<string, unknown>): Promise<boolean> => {
      oidc.discovery = extra;
      const s = await setup(oidc);
      return (await provider.check({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: s.provider }] })).ok;
    };
    assert.equal(await run({ response_types_supported: ['token'] }), false);
    assert.equal(await run({ id_token_signing_alg_values_supported: ['HS256'] }), false);
    assert.equal(await run({}), true);
  });
});

test('the package has no runtime dependency and no JWT library', () => {
  const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  assert.equal(pkg.dependencies, undefined);
});
