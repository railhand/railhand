import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectOrchError } from '@railhand/core-testkit';
import { CLIENT_ID, FakeOidc, NOW_SEC } from './fake-oidc.ts';
import { makeKey, rawJwt, signJwt } from './keys.ts';
import { login, request, setup } from './helpers.ts';

interface Case {
  name: string;
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  reason: RegExp;
}

const BAD_CLAIMS: Case[] = [
  { name: 'wrong audience', claims: { aud: 'someone-else' }, reason: /audience/ },
  { name: 'audience list without the client', claims: { aud: ['a', 'b'] }, reason: /audience/ },
  { name: 'audience list with a wrong azp', claims: { aud: [CLIENT_ID, 'b'], azp: 'b' }, reason: /authorized party/ },
  { name: 'audience list without azp', claims: { aud: [CLIENT_ID, 'b'] }, reason: /authorized party/ },
  { name: 'expired exp', claims: { exp: NOW_SEC - 61 }, reason: /expired/ },
  { name: 'missing exp', claims: { exp: undefined }, reason: /exp/ },
  { name: 'exp as text', claims: { exp: String(NOW_SEC + 100) }, reason: /exp/ },
  { name: 'wrong nonce', claims: { nonce: 'other-nonce' }, reason: /nonce/ },
  { name: 'missing nonce', claims: { nonce: undefined }, reason: /nonce/ },
  { name: 'wrong issuer', claims: { iss: 'https://evil.example' }, reason: /issuer/ },
  { name: 'missing sub', claims: { sub: undefined }, reason: /subject/ },
  { name: 'empty sub', claims: { sub: '' }, reason: /subject/ },
  { name: 'sub over 255 characters', claims: { sub: 'u'.repeat(256) }, reason: /subject/ },
  { name: 'nbf in the future', claims: { nbf: NOW_SEC + 120 }, reason: /not valid yet/ },
  { name: 'iat in the future', claims: { iat: NOW_SEC + 120 }, reason: /issued/ },
  { name: 'critical header', header: { crit: ['exp'] }, reason: /header/ },
];

for (const entry of BAD_CLAIMS) {
  test(`TC-1902 refuses a token with ${entry.name}`, async (t) => {
    const oidc = await FakeOidc.start(t);
    oidc.claims = entry.claims ?? {};
    oidc.header = entry.header ?? {};
    const s = await setup(oidc);
    const error = await expectOrchError(() => login(s));
    assert.equal(error.kind, 'permanent');
    assert.match(error.message, entry.reason);
  });
}

test('TC-1902 refuses a bad signature, accepts the good token (RS256)', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const attacker = makeKey('RS256', 'k1');
  oidc.signer = attacker;
  const error = await expectOrchError(() => login(s));
  assert.match(error.message, /signature/);
  oidc.signer = oidc.published[0] ?? attacker;
  const user = await login(s);
  assert.equal(user.id, 'user-1');
});

test('TC-1902 a changed payload byte breaks the signature', async (t) => {
  const oidc = await FakeOidc.start(t);
  const good = signJwt(oidc.signer, oidc.buildClaims('n'));
  const [head, payload, signature] = good.split('.') as [string, string, string];
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
  oidc.rawToken = `${head}.${Buffer.from(JSON.stringify({ ...claims, sub: 'admin' })).toString('base64url')}.${signature}`;
  const s = await setup(oidc);
  const error = await expectOrchError(() => login(s));
  assert.match(error.message, /signature/);
});

test('TC-1902 ES256 tokens work, and a bad ES256 signature fails', async (t) => {
  const oidc = await FakeOidc.start(t);
  const ec = makeKey('ES256', 'ec-1');
  oidc.signer = ec;
  oidc.published = [ec];
  const s = await setup(oidc);
  assert.equal((await login(s)).id, 'user-1');
  oidc.signer = makeKey('ES256', 'ec-1');
  await assert.rejects(login(s), /signature/);
});

test('an unsigned token with alg none is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  for (const alg of ['none', 'None', 'NONE']) {
    oidc.rawToken = rawJwt({ alg, kid: 'k1' }, oidc.buildClaims('x'));
    await assert.rejects(login(s), /algorithm/, alg);
  }
});

test('algorithm confusion: HS256 with the public key as secret is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  oidc.rawToken = rawJwt({ alg: 'HS256', kid: 'k1' }, oidc.buildClaims('x'), 'AAAA');
  await assert.rejects(login(s), /algorithm/);
  for (const alg of ['RS384', 'RS512', 'PS256', 'ES384', 'EdDSA', '']) {
    oidc.rawToken = rawJwt({ alg, kid: 'k1' }, oidc.buildClaims('x'), 'AAAA');
    await assert.rejects(login(s), /algorithm/, alg);
  }
});

test('the header alg must fit the type of the key', async (t) => {
  const oidc = await FakeOidc.start(t);
  const ec = makeKey('ES256', 'same');
  const rsa = makeKey('RS256', 'same');
  oidc.published = [rsa];
  oidc.signer = ec;
  const s = await setup(oidc);
  await assert.rejects(login(s), /key/);
});

test('a JWK with a different use or alg is not used', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  oidc.published = [{ ...oidc.signer, jwk: { ...oidc.signer.jwk, use: 'enc' } }];
  await assert.rejects(login(s), /key/);
  oidc.published = [{ ...oidc.signer, jwk: { ...oidc.signer.jwk, alg: 'ES256' } }];
  await assert.rejects(login(s), /key/);
});

test('TC-1902 malformed tokens are refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  const good = signJwt(oidc.signer, oidc.buildClaims('x'));
  const bad = ['', 'a.b', `${good}.extra`, 'a.b.c', `${good}=`, `${good} `, `!${good}`, rawJwt({ alg: 'RS256' }, {}).replace(/\.[^.]*$/, '.')];
  for (const token of bad) {
    oidc.rawToken = token;
    await assert.rejects(login(s), /./, `token ${token.slice(0, 12)}`);
  }
  oidc.rawToken = `${Buffer.from('[]').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.AAAA`;
  await assert.rejects(login(s), /header/);
});

test('a token without kid works when the provider has exactly one fitting key', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  oidc.header = { kid: undefined };
  assert.equal((await login(s)).id, 'user-1');
  oidc.published = [oidc.signer, makeKey('RS256', 'k2')];
  await assert.rejects(login(await setup(oidc)), /kid/);
});

test('exp is accepted inside the 60 second clock skew', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.claims = { exp: NOW_SEC - 59, iat: NOW_SEC - 100 };
  const s = await setup(oidc);
  assert.equal((await login(s)).id, 'user-1');
});

test('TC-1902 the audience may be a list when azp is the client', async (t) => {
  const oidc = await FakeOidc.start(t);
  oidc.claims = { aud: [CLIENT_ID, 'other'], azp: CLIENT_ID };
  const s = await setup(oidc);
  assert.equal((await login(s)).id, 'user-1');
});

test('TC-1902 a good token with a changed compact form is refused', async (t) => {
  const oidc = await FakeOidc.start(t);
  const s = await setup(oidc);
  // Each variant has the nonce of its own login, so only a check of the form can refuse it.
  const loginWith = async (change: (good: string) => string) => {
    const step = await s.provider.begin();
    assert.ok(step.kind === 'redirect');
    const { code, state } = oidc.authorize(step.url);
    oidc.rawToken = change(signJwt(oidc.signer, oidc.buildClaims(step.saved.nonce ?? '')));
    return s.provider.complete(request({ code, state }), step.saved);
  };
  assert.equal((await loginWith((good) => good)).id, 'user-1', 'the unchanged token logs in');
  await assert.rejects(loginWith((good) => `${good}.extra`), /compact/);
  await assert.rejects(loginWith((good) => `${good}=`), /characters/);
  await assert.rejects(loginWith((good) => `${good} `), /characters/);
  await assert.rejects(loginWith((good) => `!${good}`), /characters/);
  oidc.claims = { padding: 'x'.repeat(33_000) };
  await assert.rejects(loginWith((good) => good), /wrong size/, 'a signed token over 32768 characters');
});
