import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAuth } from '../src/auth/index.ts';
import { createOAuth3loAuth, fileFrom, readTokenFile, tokenFilePath, writeTokenFile, type OAuthFile } from '../src/auth/oauth2-3lo.ts';
import provider from '../src/index.ts';
import { CLIENT_ID_ENV, CLIENT_SECRET_ENV, fileOf, makeRig, NOW, oauthConfig, SITE } from './oauth-rig.ts';

test('TC-1814 oauth2-3lo sends the bearer token and uses the gateway URLs with the cloud ID of the login', async (t) => {
  const rig = await makeRig(t);
  await writeFile(tokenFilePath(rig.ctx), JSON.stringify(fileOf(600_000)));
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  assert.equal(auth.method, 'oauth2-3lo');
  assert.equal(await auth.header(), 'Bearer access-old');
  assert.deepEqual(await auth.sites(), { jira: `${rig.server.url}/ex/jira/cloud-9`, confluence: `${rig.server.url}/ex/confluence/cloud-9/wiki` });
  assert.equal(rig.tokenBodies.length, 0);
});

test('TC-1814 the access token is refreshed before it expires, the new refresh token is kept and the file mode is 600', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  await writeFile(path, JSON.stringify(fileOf(30_000)));
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  assert.equal(await auth.header(), 'Bearer access-1');
  assert.deepEqual(rig.tokenBodies, [{ grant_type: 'refresh_token', client_id: 'client-1', client_secret: 'secret-1', refresh_token: 'refresh-old' }]);
  const saved = JSON.parse(await readFile(path, 'utf8')) as OAuthFile;
  assert.equal(saved.refreshToken, 'refresh-1');
  assert.equal(saved.cloudId, 'cloud-9');
  assert.equal(saved.accessTokenExpiresAt, '2026-10-28T11:00:00.000Z');
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal(await auth.header(), 'Bearer access-1');
  assert.equal(rig.tokenBodies.length, 1);
  rig.clock.advance(3_560_000);
  assert.equal(await auth.header(), 'Bearer access-2');
  assert.equal(rig.tokenBodies[1]?.refresh_token, 'refresh-1');
});

test('TC-1814 two calls at the same time make one refresh', async (t) => {
  const rig = await makeRig(t);
  await writeFile(tokenFilePath(rig.ctx), JSON.stringify(fileOf(-1000)));
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  const headers = await Promise.all([auth.header(), auth.header(), auth.sites()]);
  assert.deepEqual(headers.slice(0, 2), ['Bearer access-1', 'Bearer access-1']);
  assert.equal(rig.tokenBodies.length, 1);
});

test('TC-1814 a missing login, a failed refresh and a missing client secret are permanent errors that name the login command', async (t) => {
  const rig = await makeRig(t);
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  await assert.rejects(auth.header(), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('railhand atlassian login'));
  await writeFile(tokenFilePath(rig.ctx), JSON.stringify(fileOf(-1000)));
  rig.server.addRoute({ method: 'POST', path: '/bad/token', status: 403, json: { error: 'invalid_grant' } });
  const failing = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/bad/token` } });
  await assert.rejects(failing.header(), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('could not be refreshed') && error.message.includes('railhand atlassian login'));
  const noSecret = await makeRig(t, { [CLIENT_ID_ENV]: 'client-1' });
  await writeFile(tokenFilePath(noSecret.ctx), JSON.stringify(fileOf(-1000)));
  await assert.rejects(createOAuth3loAuth(oauthConfig, SITE, noSecret.ctx, { endpoints: noSecret.endpoints }).header(), (error: Error) => error.message.includes(CLIENT_SECRET_ENV));
});

test('TC-1814 the token file path, the file check and the file content', async (t) => {
  const rig = await makeRig(t);
  assert.equal(tokenFilePath(rig.ctx, 'linux'), join(rig.ctx.dataDir, 'oauth.json'));
  assert.equal(tokenFilePath(rig.ctx, 'darwin'), join(rig.ctx.dataDir, 'oauth.json'));
  assert.match(tokenFilePath(rig.ctx, 'win32'), /\.railhand[\\/]atlassian-oauth\.json$/);
  assert.equal(await readTokenFile(`${rig.ctx.dataDir}/none.json`), undefined);
  await writeFile(`${rig.ctx.dataDir}/bad.json`, JSON.stringify({ schemaVersion: 2, cloudId: 'x' }));
  assert.equal(await readTokenFile(`${rig.ctx.dataDir}/bad.json`), undefined);
  const now = new Date(NOW);
  assert.throws(() => fileFrom({ access_token: 'a', expires_in: 10 }, now, 'c'), /offline_access/);
  assert.deepEqual(fileFrom({ access_token: 'a', expires_in: 10 }, now, 'c', fileOf(0, { scope: 's' })), { schemaVersion: 1, cloudId: 'c', accessToken: 'a', accessTokenExpiresAt: '2026-10-28T10:00:10.000Z', refreshToken: 'refresh-old', scope: 's' });
});

test('TC-1814 the config has the defaults for oauth2-3lo and createAuth builds the method', async (t) => {
  const rig = await makeRig(t);
  const parsed = provider.configSchema.parse({ atlassian: { siteUrl: SITE, auth: { method: 'oauth2-3lo', clientIdEnv: CLIENT_ID_ENV, clientSecretEnv: CLIENT_SECRET_ENV } } });
  const auth = parsed.atlassian.auth;
  if (auth.method === 'oauth2-3lo') {
    assert.equal(auth.callbackPort, 8977);
    assert.ok(auth.scopes.includes('offline_access'));
  }
  assert.equal(createAuth(auth, SITE, rig.ctx).method, 'oauth2-3lo');
  assert.equal(provider.configSchema.safeParse({ atlassian: { siteUrl: SITE, auth: { method: 'oauth2-3lo', clientIdEnv: 'a', clientSecretEnv: 'B' } } }).success, false);
});

test('a token answer without an access token never replaces the good token file', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  const good = JSON.stringify(fileOf(-1000));
  await writeFile(path, good);
  rig.server.addRoute({ method: 'POST', path: '/odd/token', json: { expires_in: 3600, refresh_token: 'refresh-x' } });
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/odd/token` } });
  await assert.rejects(auth.header(), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('railhand atlassian login'));
  assert.equal(await readFile(path, 'utf8'), good);
});

test('a failed token file write removes its temp file', async (t) => {
  const rig = await makeRig(t);
  const path = `${rig.ctx.dataDir}/blocked.json`;
  await mkdir(path);
  await assert.rejects(writeTokenFile(rig.ctx, path, fileOf(1000)));
  assert.deepEqual((await readdir(rig.ctx.dataDir)).filter((name) => name.endsWith('.tmp')), []);
});
