import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import type { CommandIo } from '@railhand/core-api';
import { DEFAULT_OAUTH_SCOPES } from '../src/config.ts';
import provider from '../src/index.ts';
import { authorizeUrl, browserCommand, makeLoginCommand, type LoginOptions } from '../src/commands/login.ts';
import { tokenFilePath, type OAuthFile } from '../src/auth/oauth2-3lo.ts';
import { CLIENT_ID_ENV, CLIENT_SECRET_ENV, makeRig, oauthConfig, SITE, type OAuthRig } from './oauth-rig.ts';

function configOf(auth: Record<string, unknown>): ReturnType<typeof provider.configSchema.parse> {
  return provider.configSchema.parse({ atlassian: { siteUrl: SITE, auth } });
}

const OAUTH = { method: 'oauth2-3lo', clientIdEnv: CLIENT_ID_ENV, clientSecretEnv: CLIENT_SECRET_ENV, callbackPort: 0 };

interface Run {
  code: number;
  out: string;
  err: string;
}

function io(): { io: CommandIo; text: () => { out: string; err: string } } {
  let out = '';
  let err = '';
  return { io: { out: (text) => (out += text), err: (text) => (err += text) }, text: () => ({ out, err }) };
}

/** Runs the login. `browser` gets the authorize URL and plays the person. */
async function login(rig: OAuthRig, options: LoginOptions, args: string[] = [], auth: Record<string, unknown> = OAUTH): Promise<Run> {
  const command = makeLoginCommand(configOf(auth), rig.ctx, { endpoints: rig.endpoints, ...options });
  const sink = io();
  const code = await command.run(args, sink.io);
  return { code, ...sink.text() };
}

/** What the browser does after the person allows the access: it calls the redirect URL. */
async function redirect(authorize: string, params: Record<string, string>): Promise<number> {
  const url = new URL(authorize);
  const target = new URL(url.searchParams.get('redirect_uri') ?? '');
  for (const [name, value] of Object.entries(params)) target.searchParams.set(name, value);
  return (await fetch(target)).status;
}

const stateOf = (authorize: string): string => new URL(authorize).searchParams.get('state') ?? '';

test('TC-1814 login opens the browser, gets the code on 127.0.0.1, asks for the tokens and keeps them with mode 600', async (t) => {
  const rig = await makeRig(t);
  let opened = '';
  const run = await login(rig, {
    openBrowser: async (url) => {
      opened = url;
      assert.equal(await redirect(url, { code: 'code-1', state: stateOf(url) }), 200);
    },
  });
  assert.equal(run.code, 0, run.err);
  const url = new URL(opened);
  assert.equal(`${url.origin}${url.pathname}`, `${rig.server.url}/authorize`);
  assert.deepEqual(
    [url.searchParams.get('client_id'), url.searchParams.get('response_type'), url.searchParams.get('audience'), url.searchParams.get('prompt'), url.searchParams.get('scope')],
    ['client-1', 'code', 'api.atlassian.com', 'consent', DEFAULT_OAUTH_SCOPES.join(' ')],
  );
  assert.match(url.searchParams.get('redirect_uri') ?? '', /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.deepEqual(rig.tokenBodies, [{ grant_type: 'authorization_code', client_id: 'client-1', client_secret: 'secret-1', code: 'code-1', redirect_uri: url.searchParams.get('redirect_uri') }]);
  const accessCall = rig.server.requestsTo('GET', '/oauth/token/accessible-resources')[0];
  assert.equal(accessCall?.headers.authorization, 'Bearer access-1');
  const path = tokenFilePath(rig.ctx);
  const saved = JSON.parse(await readFile(path, 'utf8')) as OAuthFile;
  assert.deepEqual([saved.cloudId, saved.accessToken, saved.refreshToken], ['cloud-9', 'access-1', 'refresh-1']);
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.match(run.out, /Open this URL/);
  assert.match(run.out, /Logged in to https:\/\/yourcompany\.atlassian\.net/);
  assert.doesNotMatch(run.out + run.err, /access-1|refresh-1|secret-1/);
});

test('TC-1814 login ignores a call with a wrong state or another path and waits for the right one', async (t) => {
  const rig = await makeRig(t);
  const run = await login(rig, {
    openBrowser: async (url) => {
      assert.equal(await redirect(url, { code: 'evil', state: 'wrong' }), 400);
      const other = new URL(new URL(url).searchParams.get('redirect_uri') ?? '');
      other.pathname = '/other';
      assert.equal((await fetch(other)).status, 404);
      assert.equal(await redirect(url, { state: stateOf(url) }), 400);
      assert.equal(await redirect(url, { code: 'code-2', state: stateOf(url) }), 200);
    },
  });
  assert.equal(run.code, 0, run.err);
  assert.equal(rig.tokenBodies[0]?.code, 'code-2');
});

test('TC-1814 login fails with exit 1 when the person denies the access or the site is not in the login', async (t) => {
  const rig = await makeRig(t);
  const denied = await login(rig, { openBrowser: async (url) => {
    await redirect(url, { error: 'access_denied', error_description: 'The user said no', state: stateOf(url) });
  } });
  assert.equal(denied.code, 1);
  assert.match(denied.err, /access_denied/);
  assert.equal(rig.tokenBodies.length, 0);
  const other = configOf({ ...OAUTH });
  const command = makeLoginCommand({ ...other, atlassian: { ...other.atlassian, siteUrl: 'https://missing.atlassian.net' } }, rig.ctx, { endpoints: rig.endpoints, openBrowser: async (url) => {
    await redirect(url, { code: 'c', state: stateOf(url) });
  } });
  const sink = io();
  assert.equal(await command.run([], sink.io), 1);
  assert.match(sink.text().err, /no access to https:\/\/missing\.atlassian\.net.*https:\/\/other\.atlassian\.net/);
});

test('TC-1814 login fails with exit 1 when the browser does not come back in time', async (t) => {
  const rig = await makeRig(t);
  const pending = login(rig, { openBrowser: () => Promise.resolve(), timeoutMs: 5000 });
  while (rig.clock.pendingSleeps() === 0) await delay(5);
  rig.clock.advance(5000);
  const run = await pending;
  assert.equal(run.code, 1);
  assert.match(run.err, /did not come back in time/);
});

test('TC-1814 login still works when the browser cannot be opened, because the URL is printed', async (t) => {
  const rig = await makeRig(t);
  const calls: string[] = [];
  const ctx = { ...rig.ctx, exec: (command: string, args: string[]) => { calls.push(`${command} ${args[0] ?? ''}`.trim()); return Promise.resolve({ exitCode: 1, stdout: '', stderr: '', timedOut: false }); } };
  const command = makeLoginCommand(configOf(OAUTH), ctx, { endpoints: rig.endpoints, platform: 'linux' });
  const sink = io();
  const pending = command.run([], sink.io);
  while (!/http:\/\/127\.0\.0\.1[^\s]*\/authorize/.test(sink.text().out) || calls.length === 0 || sink.text().err === '') await delay(5);
  const url = /(http:\/\/127\.0\.0\.1\S+)/.exec(sink.text().out)?.[1] ?? '';
  await redirect(url, { code: 'code-3', state: stateOf(url) });
  assert.equal(await pending, 0);
  assert.match(sink.text().err, /The browser did not open \(xdg-open exited with code 1\)/);
  assert.equal(calls[0]?.startsWith('xdg-open http://127.0.0.1'), true);
});

test('TC-1814 login checks the call, the method and the client variables', async (t) => {
  const rig = await makeRig(t, { [CLIENT_ID_ENV]: 'client-1' });
  assert.equal((await login(rig, {}, ['extra'])).code, 2);
  const wrong = await login(rig, {}, [], { method: 'api-token', emailEnv: 'E', tokenEnv: 'T' });
  assert.equal(wrong.code, 2);
  assert.match(wrong.err, /only for atlassian\.auth\.method oauth2-3lo/);
  const noSecret = await login(rig, {});
  assert.equal(noSecret.code, 1);
  assert.match(noSecret.err, new RegExp(CLIENT_SECRET_ENV));
});

test('TC-1814 the browser command has no shell and the authorize URL has all fields', () => {
  assert.deepEqual(browserCommand('http://x', 'darwin'), { command: 'open', args: ['http://x'] });
  assert.deepEqual(browserCommand('http://x', 'win32'), { command: 'rundll32', args: ['url.dll,FileProtocolHandler', 'http://x'] });
  assert.deepEqual(browserCommand('http://x', 'linux'), { command: 'xdg-open', args: ['http://x'] });
  const url = new URL(authorizeUrl({ authorize: 'https://auth.atlassian.com/authorize', token: '', resources: '', gateway: '' }, oauthConfig, 'id', 'http://127.0.0.1:1/callback', 's1'));
  assert.equal(url.searchParams.get('state'), 's1');
  assert.equal(url.host, 'auth.atlassian.com');
});
