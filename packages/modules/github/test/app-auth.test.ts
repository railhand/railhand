import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FakeHttpRoute } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { API, REPO } from './helpers.ts';
import { APP_ID, APP_ID_ENV, expiresIn, KEY_ENV, makeAppHost, makeKeys, readJwt } from './app-rig.ts';

const INSTALLATION = `${API}/orgs/yourcompany-oss/installation`;
const ACCESS = `${API}/app/installations/42/access_tokens`;

type Failure = Error & { kind?: string };

function tokenRoute(): FakeHttpRoute {
  let n = 0;
  return {
    method: 'POST',
    path: ACCESS,
    reply: () => {
      n += 1;
      return { status: 201, json: { token: `ghs_install_${String(n)}`, expires_at: expiresIn(n === 1 ? 60 : 120) } };
    },
  };
}

const installationRoute: FakeHttpRoute = { method: 'GET', path: INSTALLATION, json: { id: 42 } };

function basicOf(token: string): string {
  return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
}

test('TC-1203 the installation token is cached until 5 minutes before it expires', async (t) => {
  const { pem, publicKey } = makeKeys();
  const rig = await makeAppHost(t, [installationRoute, tokenRoute()], { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem } });
  const first = await rig.host.gitAuthEnv(REPO);
  assert.equal(first.GIT_CONFIG_VALUE_0, basicOf('ghs_install_1'));
  rig.clock.advance(50 * 60_000);
  assert.equal((await rig.host.gitAuthEnv(REPO)).GIT_CONFIG_VALUE_0, basicOf('ghs_install_1'));
  assert.equal(rig.count('POST', ACCESS), 1);
  rig.clock.advance(6 * 60_000);
  assert.equal((await rig.host.gitAuthEnv(REPO)).GIT_CONFIG_VALUE_0, basicOf('ghs_install_2'));
  assert.equal(rig.count('POST', ACCESS), 2);
  assert.equal(rig.count('GET', INSTALLATION), 1);
  const jwt = readJwt(rig.server.requestsTo('POST', ACCESS)[0]?.headers.authorization, publicKey);
  assert.equal(jwt.signatureOk, true);
});

test('TC-1203 the JWT is RS256 with iat 60 s before now, exp 9 minutes after now and the app ID as issuer', async (t) => {
  const { pem, publicKey } = makeKeys();
  const rig = await makeAppHost(t, [installationRoute, tokenRoute()], { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem } });
  await rig.host.gitAuthEnv(REPO);
  const now = Date.parse('2026-10-28T10:00:00Z') / 1000;
  for (const request of [rig.server.requestsTo('GET', INSTALLATION)[0], rig.server.requestsTo('POST', ACCESS)[0]]) {
    const jwt = readJwt(request?.headers.authorization, publicKey);
    assert.deepEqual(jwt.header, { alg: 'RS256', typ: 'JWT' });
    assert.deepEqual(jwt.payload, { iat: now - 60, exp: now + 540, iss: APP_ID });
    assert.equal(jwt.signatureOk, true);
  }
});

test('TC-1203 the token goes to the API as a bearer header and many calls share one token request', async (t) => {
  const { pem } = makeKeys();
  const pulls = { method: 'GET', path: `${API}/repos/${REPO.owner}/${REPO.name}/pulls`, json: [] };
  const rig = await makeAppHost(t, [installationRoute, tokenRoute(), pulls], { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem } });
  await Promise.all([rig.host.findPullRequest(REPO, 'a'), rig.host.findPullRequest(REPO, 'b'), rig.host.gitAuthEnv(REPO)]);
  assert.equal(rig.count('POST', ACCESS), 1);
  assert.equal(rig.server.requestsTo('GET', pulls.path)[0]?.headers.authorization, 'Bearer ghs_install_1');
});

test('TC-1203 installationId skips the installation lookup', async (t) => {
  const { pem } = makeKeys();
  const rig = await makeAppHost(t, [tokenRoute()], { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem }, installationId: 42 });
  await rig.host.gitAuthEnv(REPO);
  assert.equal(rig.server.requests.length, 1);
});

test('TC-1203 a user account installation is found when the org lookup gives 404', async (t) => {
  const { pem } = makeKeys();
  const routes: FakeHttpRoute[] = [
    { method: 'GET', path: INSTALLATION, status: 404, json: { message: 'Not Found' } },
    { method: 'GET', path: `${API}/users/yourcompany-oss/installation`, json: { id: 42 } },
    tokenRoute(),
  ];
  const rig = await makeAppHost(t, routes, { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem } });
  assert.equal((await rig.host.gitAuthEnv(REPO)).GIT_CONFIG_VALUE_0, basicOf('ghs_install_1'));
});

test('TC-1203 without orgs the only installation of the app is used, and several are refused', async (t) => {
  const { pem } = makeKeys();
  const list = `${API}/app/installations`;
  const one = await makeAppHost(t, [{ method: 'GET', path: list, json: [{ id: 42 }] }, tokenRoute()], {
    secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem },
    orgs: [],
  });
  assert.equal((await one.host.gitAuthEnv(REPO)).GIT_CONFIG_VALUE_0, basicOf('ghs_install_1'));
  const many = await makeAppHost(t, [{ method: 'GET', path: list, json: [{ id: 1 }, { id: 2 }] }], {
    secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem },
    orgs: [],
  });
  await assert.rejects(many.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes('installationId'));
});

test('TC-1203 a key with escaped line breaks from a secret store works', async (t) => {
  const { pem } = makeKeys();
  const escaped = pem.trim().replaceAll('\n', '\\n');
  const rig = await makeAppHost(t, [installationRoute, tokenRoute()], { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: escaped } });
  assert.equal((await rig.host.gitAuthEnv(REPO)).GIT_CONFIG_VALUE_0, basicOf('ghs_install_1'));
});

test('TC-1203 check calls GET /app with the JWT and names the app', async (t) => {
  const { pem, publicKey } = makeKeys();
  const rig = await makeAppHost(t, [{ method: 'GET', path: `${API}/app`, json: { slug: 'railhand-bot', name: 'Railhand' } }], {
    secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem },
  });
  const message = await provider.check(rig.instance);
  assert.match(message.message, /railhand-bot/);
  assert.equal(readJwt(rig.server.requests[0]?.headers.authorization, publicKey).signatureOk, true);
});

test('TC-1203 check fails with kind permanent on 401', async (t) => {
  const { pem } = makeKeys();
  const rig = await makeAppHost(t, [{ method: 'GET', path: `${API}/app`, status: 401, json: { message: 'A JSON web token could not be decoded' } }], {
    secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem },
  });
  await assert.rejects(provider.check(rig.instance), (error: Failure) => error.kind === 'permanent');
});

test('TC-1203 a missing variable is a permanent error that names the variable', async (t) => {
  const { pem } = makeKeys();
  const noKey = await makeAppHost(t, [], { secrets: { [APP_ID_ENV]: APP_ID } });
  await assert.rejects(noKey.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes(KEY_ENV));
  const noId = await makeAppHost(t, [], { secrets: { [KEY_ENV]: pem } });
  await assert.rejects(noId.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes(APP_ID_ENV));
});

test('TC-1203 a broken key gives a permanent error and the key text is not in the message or the logs', async (t) => {
  const secret = 'not-a-pem-SECRET-KEY-TEXT';
  const rig = await makeAppHost(t, [], { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: secret } });
  await assert.rejects(rig.host.gitAuthEnv(REPO), (error: Failure) => {
    assert.equal(error.kind, 'permanent');
    assert.ok(!error.message.includes(secret));
    assert.match(error.message, new RegExp(KEY_ENV));
    return true;
  });
  assert.ok(!JSON.stringify(rig.ctx.logs).includes(secret));
});

test('TC-1203 an error of the token request does not carry the JWT or the key', async (t) => {
  const { pem } = makeKeys();
  const routes: FakeHttpRoute[] = [installationRoute, { method: 'POST', path: ACCESS, status: 401, json: { message: 'Bad credentials' } }];
  const rig = await makeAppHost(t, routes, { secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem } });
  await assert.rejects(rig.host.gitAuthEnv(REPO), (error: Failure) => {
    assert.equal(error.kind, 'permanent');
    const jwt = (rig.server.requests[1]?.headers.authorization ?? '').replace('Bearer ', '');
    assert.ok(!error.message.includes(jwt));
    assert.ok(!error.message.includes('BEGIN'));
    return true;
  });
  assert.ok(!JSON.stringify(rig.ctx.logs).includes('BEGIN'));
});

test('TC-1203 an installation answer without a valid id is a permanent error and no token request is sent', async (t) => {
  const { pem } = makeKeys();
  const secrets = { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem };
  const noId = await makeAppHost(t, [{ method: 'GET', path: INSTALLATION, json: { message: 'ok' } }, tokenRoute()], { secrets });
  await assert.rejects(noId.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes('without a valid id'));
  assert.equal(noId.server.requests.length, 1);
  const textId = await makeAppHost(t, [{ method: 'GET', path: INSTALLATION, json: { id: 'abc' } }, tokenRoute()], { secrets });
  await assert.rejects(textId.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes('without a valid id'));
  const list = `${API}/app/installations`;
  const listNoId = await makeAppHost(t, [{ method: 'GET', path: list, json: [{ name: 'x' }] }, tokenRoute()], { secrets, orgs: [] });
  await assert.rejects(listNoId.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes('without a valid id'));
  const notList = await makeAppHost(t, [{ method: 'GET', path: list, json: { id: 42 } }, tokenRoute()], { secrets, orgs: [] });
  await assert.rejects(notList.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent' && error.message.includes('installationId'));
});

test('TC-1203 the answer without a token or an expiry is a permanent error', async (t) => {
  const { pem } = makeKeys();
  const rig = await makeAppHost(t, [installationRoute, { method: 'POST', path: ACCESS, status: 201, json: {} }], {
    secrets: { [APP_ID_ENV]: APP_ID, [KEY_ENV]: pem },
  });
  await assert.rejects(rig.host.gitAuthEnv(REPO), (error: Failure) => error.kind === 'permanent');
});
