import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { createAuth } from '../src/auth/index.ts';
import { createClientCredentialsAuth, type ClientCredentialsConfig } from '../src/auth/client-credentials.ts';
import { tokenFilePath } from '../src/auth/oauth2-3lo.ts';
import provider from '../src/index.ts';
import { CLIENT_ID_ENV, CLIENT_SECRET_ENV, makeRig, SITE } from './oauth-rig.ts';

const config: ClientCredentialsConfig = { method: 'oauth2-client-credentials', clientIdEnv: CLIENT_ID_ENV, clientSecretEnv: CLIENT_SECRET_ENV };

type Failure = Error & { kind?: string };

test('TC-1814 oauth2-client-credentials asks for a token with the client ID and secret and sends it as a bearer header', async (t) => {
  const rig = await makeRig(t);
  const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: rig.endpoints });
  assert.equal(auth.method, 'oauth2-client-credentials');
  assert.equal(await auth.header(), 'Bearer access-1');
  assert.deepEqual(rig.tokenBodies, [
    { grant_type: 'client_credentials', client_id: 'client-1', client_secret: 'secret-1', audience: 'api.atlassian.com' },
  ]);
});

test('TC-1814 the gateway URLs use the cloud ID that accessible-resources gives for the site, found once', async (t) => {
  const rig = await makeRig(t);
  const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: rig.endpoints });
  const expected = { jira: `${rig.server.url}/ex/jira/cloud-9`, confluence: `${rig.server.url}/ex/confluence/cloud-9/wiki` };
  assert.deepEqual(await auth.sites(), expected);
  assert.deepEqual(await auth.sites(), expected);
  assert.equal(rig.server.requestsTo('GET', '/oauth/token/accessible-resources').length, 1);
  assert.equal(rig.server.requestsTo('GET', '/oauth/token/accessible-resources')[0]?.headers.authorization, 'Bearer access-1');
});

test('TC-1814 a cloudId in the config skips the lookup', async (t) => {
  const rig = await makeRig(t);
  const auth = createClientCredentialsAuth({ ...config, cloudId: 'cloud-7' }, SITE, rig.ctx, { endpoints: rig.endpoints });
  assert.equal((await auth.sites()).jira, `${rig.server.url}/ex/jira/cloud-7`);
  assert.equal(rig.server.requests.length, 0);
});

test('TC-1814 the token is cached until 5 minutes before the 60 minutes end, then a new one is requested', async (t) => {
  const rig = await makeRig(t);
  const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: rig.endpoints });
  assert.equal(await auth.header(), 'Bearer access-1');
  rig.clock.advance(54 * 60_000);
  assert.equal(await auth.header(), 'Bearer access-1');
  assert.equal(rig.tokenBodies.length, 1);
  rig.clock.advance(2 * 60_000);
  assert.equal(await auth.header(), 'Bearer access-2');
  assert.equal(rig.tokenBodies.length, 2);
});

test('TC-1814 calls at the same time make one token request', async (t) => {
  const rig = await makeRig(t);
  const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: rig.endpoints });
  const values = await Promise.all([auth.header(), auth.header(), auth.sites()]);
  assert.deepEqual(values.slice(0, 2), ['Bearer access-1', 'Bearer access-1']);
  assert.equal(rig.tokenBodies.length, 1);
});

test('TC-1814 a missing variable is a permanent error that names the variable', async (t) => {
  const rig = await makeRig(t, { [CLIENT_ID_ENV]: 'client-1' });
  const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: rig.endpoints });
  await assert.rejects(auth.header(), (error: Failure) => error.kind === 'permanent' && error.message.includes(CLIENT_SECRET_ENV));
});

test('TC-1814 a refused token request is permanent and a failing server is transient, and the secret is in no message', async (t) => {
  const rig = await makeRig(t);
  rig.server.addRoute({ method: 'POST', path: '/denied/token', status: 401, json: { error: 'access_denied', client_secret: 'secret-1' } });
  rig.server.addRoute({ method: 'POST', path: '/down/token', status: 503, json: {} });
  const denied = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/denied/token` } });
  await assert.rejects(denied.header(), (error: Failure) => {
    assert.equal(error.kind, 'permanent');
    assert.ok(!error.message.includes('secret-1'));
    return true;
  });
  const down = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/down/token` } });
  await assert.rejects(down.header(), (error: Failure) => error.kind === 'transient');
  assert.ok(!JSON.stringify(rig.ctx.logs).includes('secret-1'));
});

test('TC-1814 a site that the credentials cannot reach is a permanent error', async (t) => {
  const rig = await makeRig(t);
  const auth = createClientCredentialsAuth(config, 'https://unknown.atlassian.net', rig.ctx, { endpoints: rig.endpoints });
  await assert.rejects(auth.sites(), (error: Failure) => error.kind === 'permanent' && error.message.includes('unknown.atlassian.net'));
});

test('TC-1814 an accessible-resources answer that is not a list of sites is a permanent error, not a TypeError', async (t) => {
  const rig = await makeRig(t);
  const answers = { object: { message: 'unexpected' }, 'no url': [{ id: 'cloud-9' }], 'no id': [{ url: `${SITE}/` }], 'number id': [{ id: 9, url: `${SITE}/` }] };
  for (const [name, json] of Object.entries(answers)) {
    rig.server.addRoute({ method: 'GET', path: `/${name.replace(' ', '-')}/resources`, json });
    const resources = `${rig.server.url}/${name.replace(' ', '-')}/resources`;
    const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: { ...rig.endpoints, resources } });
    await assert.rejects(auth.sites(), (error: Failure) => error.kind === 'permanent' && error.message.includes('not valid'), name);
  }
});

test('TC-1814 an answer without an access token is a permanent error', async (t) => {
  const rig = await makeRig(t);
  rig.server.addRoute({ method: 'POST', path: '/empty/token', json: { expires_in: 3600 } });
  const auth = createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/empty/token` } });
  await assert.rejects(auth.header(), (error: Failure) => error.kind === 'permanent');
});

test('TC-1814 no token file is written, because the credentials are not stored', async (t) => {
  const rig = await makeRig(t);
  await createClientCredentialsAuth(config, SITE, rig.ctx, { endpoints: rig.endpoints }).header();
  // The folder `home` is the home folder of the test context. Nothing else is there, and the token file does not exist.
  assert.deepEqual((await readdir(rig.ctx.dataDir)).filter((name) => name !== 'home'), []);
  assert.equal(existsSync(tokenFilePath(rig.ctx)), false);
});

test('TC-1814 createAuth and the config schema know the method', () => {
  const parsed = provider.configSchema.parse({ atlassian: { siteUrl: SITE, auth: { method: 'oauth2-client-credentials', clientIdEnv: 'A_ID', clientSecretEnv: 'A_SECRET' } } });
  assert.equal(parsed.atlassian.auth.method, 'oauth2-client-credentials');
  assert.equal(provider.configSchema.safeParse({ atlassian: { siteUrl: SITE, auth: { method: 'oauth2-client-credentials', clientIdEnv: 'A_ID' } } }).success, false);
  assert.equal(provider.configSchema.safeParse({ atlassian: { siteUrl: SITE, auth: { method: 'oauth2-client-credentials', clientIdEnv: 'a', clientSecretEnv: 'S' } } }).success, false);
});

test('TC-1814 createAuth makes the method from the config', async (t) => {
  const rig = await makeRig(t);
  assert.equal(createAuth(config, SITE, rig.ctx).method, 'oauth2-client-credentials');
});
