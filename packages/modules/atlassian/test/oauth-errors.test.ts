import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createOAuth3loAuth, tokenFilePath } from '../src/auth/oauth2-3lo.ts';
import { fileOf, makeRig, oauthConfig, SITE } from './oauth-rig.ts';

type Kinded = Error & { kind?: string };

for (const status of [503, 429]) {
  test(`a token refresh that gets HTTP ${String(status)} stays transient, so the story is not blocked and no new login is asked`, async (t) => {
    const rig = await makeRig(t);
    const path = tokenFilePath(rig.ctx);
    const old = JSON.stringify(fileOf(-1000));
    await writeFile(path, old);
    rig.server.addRoute({ method: 'POST', path: '/down/token', status, json: { error: 'busy' } });
    const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/down/token` } });
    await assert.rejects(auth.header(), (error: Kinded) => error.kind === 'transient' && !error.message.includes('railhand atlassian login'));
    assert.equal(await readFile(path, 'utf8'), old);
  });
}

test('a token refresh that the server refuses with HTTP 400 is still permanent and asks for a new login', async (t) => {
  const rig = await makeRig(t);
  await writeFile(tokenFilePath(rig.ctx), JSON.stringify(fileOf(-1000)));
  rig.server.addRoute({ method: 'POST', path: '/bad/token', status: 400, json: { error: 'invalid_grant' } });
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/bad/token` } });
  await assert.rejects(auth.header(), (error: Kinded) => error.kind === 'permanent' && error.message.includes('railhand atlassian login'));
});

test('a token file with another schemaVersion is a permanent error that names the version, and it is not changed', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  const newer = JSON.stringify({ ...fileOf(-1000), schemaVersion: 2 });
  await writeFile(path, newer);
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  await assert.rejects(auth.header(), (error: Kinded) => error.kind === 'permanent' && error.message.includes('schemaVersion 2') && error.message.includes(path));
  await assert.rejects(auth.sites(), (error: Kinded) => error.kind === 'permanent' && error.message.includes('schemaVersion 2'));
  assert.equal(rig.tokenBodies.length, 0);
  assert.equal(await readFile(path, 'utf8'), newer);
});

test('a token file that is not JSON or has no schemaVersion still means no login', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  await writeFile(path, 'not json');
  await assert.rejects(auth.header(), (error: Kinded) => error.kind === 'permanent' && error.message.includes('No Atlassian login'));
  await writeFile(path, 'null');
  await assert.rejects(auth.header(), (error: Kinded) => error.kind === 'permanent' && error.message.includes('No Atlassian login'));
  await writeFile(path, JSON.stringify({ cloudId: 'x' }));
  await assert.rejects(auth.header(), (error: Kinded) => error.kind === 'permanent' && error.message.includes('No Atlassian login'));
});

test('the tokens and the client secret never reach ctx.logs, also after a refresh and a failed refresh', async (t) => {
  const rig = await makeRig(t);
  await writeFile(tokenFilePath(rig.ctx), JSON.stringify(fileOf(-1000)));
  const auth = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: rig.endpoints });
  assert.equal(await auth.header(), 'Bearer access-1');
  rig.clock.advance(3_600_000);
  rig.server.addRoute({ method: 'POST', path: '/bad/token', status: 400, json: { error: 'invalid_grant', refresh_token: 'refresh-1' } });
  const failing = createOAuth3loAuth(oauthConfig, SITE, rig.ctx, { endpoints: { ...rig.endpoints, token: `${rig.server.url}/bad/token` } });
  await assert.rejects(failing.header());
  assert.doesNotMatch(JSON.stringify(rig.ctx.logs), /access-1|access-old|refresh-1|refresh-old|secret-1/);
});
