import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NULL_DEVICE, tempDir, testModuleContext } from '@railhand/core-testkit';
import provider, { deriveSite, gitAuthEnv } from '../src/index.ts';
import { API, fixtureRoute, makeHost, REPO, TOKEN, TOKEN_ENV } from './helpers.ts';

test('TC-1202 the token is sent as a bearer header and check reads the user', async (t) => {
  const { instance, server } = await makeHost(t, [fixtureRoute('GET', `${API}/user`, 'user.json')]);
  const result = await provider.check(instance);
  assert.equal(result.ok, true);
  assert.match(result.message, /octocat/);
  assert.equal(server.requests[0]?.headers.authorization, `Bearer ${TOKEN}`);
});

test('TC-1202 check fails with kind permanent on 401', async (t) => {
  const { instance } = await makeHost(t, [{ method: 'GET', path: `${API}/user`, status: 401, json: { message: 'Bad credentials' } }]);
  await assert.rejects(provider.check(instance), (error: Error & { kind?: string }) => error.name === 'OrchError' && error.kind === 'permanent');
});

test('TC-1202 check fails with kind permanent on 403', async (t) => {
  const { instance } = await makeHost(t, [{ method: 'GET', path: `${API}/user`, status: 403, json: { message: 'Forbidden' } }]);
  await assert.rejects(provider.check(instance), (error: Error & { kind?: string }) => error.kind === 'permanent');
});

test('TC-1202 a missing token variable is a permanent error that names the variable', async (t) => {
  const { host } = await makeHost(t, [], { secrets: {} });
  await assert.rejects(host.findPullRequest(REPO, 'b'), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes(TOKEN_ENV));
});

test('TC-1204 gitAuthEnv has the three variables and the token is never in a URL', async (t) => {
  const { host } = await makeHost(t, [], { secrets: { [TOKEN_ENV]: 't' } });
  const env = await host.gitAuthEnv(REPO);
  assert.deepEqual(Object.keys(env).sort(), ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']);
  assert.equal(env.GIT_CONFIG_COUNT, '1');
  assert.match(env.GIT_CONFIG_KEY_0 ?? '', /^http\.http:\/\/127\.0\.0\.1:\d+\/\.extraheader$/);
  assert.equal(env.GIT_CONFIG_VALUE_0, 'AUTHORIZATION: basic eC1hY2Nlc3MtdG9rZW46dA==');
});

test('TC-1204 real git reads the extraheader from these variables', async (t) => {
  const { host, ctx } = await makeHost(t, [], { secrets: { [TOKEN_ENV]: 't' } });
  const env = await host.gitAuthEnv(REPO);
  const home = await tempDir(t);
  const key = env.GIT_CONFIG_KEY_0 ?? '';
  const result = await ctx.exec('git', ['config', '--get', key.replace(/^http\./, 'http.').replace(/\.extraheader$/, '.extraheader')], {
    env: { ...env, HOME: home, PATH: process.env.PATH ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), env.GIT_CONFIG_VALUE_0);
});

test('TC-1222 real git does not send the extraheader of an https site to a plain http remote', async (t) => {
  const site = deriveSite('https://github.yourcompany.example/api/v3');
  assert.ok(site);
  const env = gitAuthEnv(site, 't');
  const ctx = await testModuleContext({ moduleId: 'github' });
  const home = await tempDir(t);
  // `--get-urlmatch` answers which header `git` would send to this URL. It opens no connection.
  const headerFor = (url: string) =>
    ctx.exec('git', ['config', '--get-urlmatch', 'http.extraheader', url], {
      env: { ...env, HOME: home, PATH: process.env.PATH ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NULL_DEVICE },
    });
  const secure = await headerFor('https://github.yourcompany.example/yourcompany-oss/demo-service.git');
  assert.equal(secure.stdout.trim(), env.GIT_CONFIG_VALUE_0, secure.stderr);
  const plain = await headerFor('http://github.yourcompany.example/yourcompany-oss/demo-service.git');
  assert.equal(plain.stdout.trim(), '', plain.stderr);
  assert.equal(plain.exitCode, 1);
});
