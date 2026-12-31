import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { FakeOidc, NOW_SEC } from './fake-oidc.ts';
import { makeKey } from './keys.ts';
import { login, setup } from './helpers.ts';

const JWKS = '/jwks';

test('TC-1903 the keys are cached, and a new kid after a rotation loads them once more', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  await login(s);
  await login(s);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 1, 'the second login uses the cache');
  const rotated = makeKey('RS256', 'k2');
  oidc.signer = rotated;
  oidc.published = [rotated];
  const user = await login(s);
  assert.equal(user.id, 'user-1');
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 2, 'exactly one reload');
  await login(s);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 2, 'the new keys are cached');
});

test('TC-1903 an unknown kid that the provider never publishes reloads once and then fails', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  await login(s);
  oidc.signer = makeKey('RS256', 'ghost');
  await assert.rejects(login(s), /key/);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 2);
});

test('repeated unknown kids do not make a request storm', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  await login(s);
  oidc.signer = makeKey('RS256', 'ghost');
  for (let i = 0; i < 5; i += 1) await assert.rejects(login(s), /key/);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 2, 'one reload in the first 30 seconds');
  s.clock.advance(31_000);
  await assert.rejects(login(s), /key/);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 3);
});

test('the first load of an empty cache is not followed by a reload for an unknown kid', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.signer = makeKey('RS256', 'ghost');
  const s = await setup(oidc);
  await assert.rejects(login(s), /key/);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 1);
});

test('the keys are loaded again after the cache time of one hour', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.claims = { exp: NOW_SEC + 7200 };
  const s = await setup(oidc);
  await login(s);
  s.clock.advance(61 * 60 * 1000);
  await login(s);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 2);
});

test('TC-1902 keys with a type that the module does not support are ignored', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const odd = { ...oidc.signer, jwk: { kty: 'oct', kid: 'k1', k: 'AAAA' } };
  oidc.published = [odd, oidc.signer];
  assert.equal((await login(s)).id, 'user-1');
});

test('TC-1902 an RSA key under 2048 bits is not used', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const small = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const jwk = { ...small.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
  oidc.published = [{ ...oidc.signer, jwk }];
  oidc.signer = { ...oidc.signer, privateKey: small.privateKey };
  await assert.rejects(login(s), /key/);
});

test('an error answer of the JWKS endpoint gives an OrchError', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  oidc.server.addRoute({ method: 'GET', path: '/jwks-broken', status: 500, json: {} });
  oidc.discovery = { jwks_uri: `${oidc.issuer}/jwks-broken` };
  await assert.rejects(login(s));
});

test('TC-1903 logins at the same time after a key rotation all succeed with one reload', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  await login(s);
  const rotated = makeKey('RS256', 'k2');
  oidc.signer = rotated;
  oidc.published = [rotated];
  const users = await Promise.all([login(s), login(s), login(s)]);
  assert.deepEqual(users.map((user) => user.id), ['user-1', 'user-1', 'user-1']);
  assert.equal(oidc.server.requestsTo('GET', JWKS).length, 2, 'exactly one reload');
});
