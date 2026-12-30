import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { CommandIo, ExecOptions, ExecResult } from '@railhand/core-api';
import { tokenFilePath } from '../src/auth/oauth2-3lo.ts';
import { makeLoginCommand, type LoginOptions } from '../src/commands/login.ts';
import provider from '../src/index.ts';
import { CLIENT_ID_ENV, CLIENT_SECRET_ENV, fileOf, makeRig, SITE, type OAuthRig } from './oauth-rig.ts';

const OAUTH = { method: 'oauth2-3lo', clientIdEnv: CLIENT_ID_ENV, clientSecretEnv: CLIENT_SECRET_ENV, callbackPort: 0 };

function configOf(auth: Record<string, unknown> = OAUTH): ReturnType<typeof provider.configSchema.parse> {
  return provider.configSchema.parse({ atlassian: { siteUrl: SITE, auth } });
}

interface Run {
  code: number;
  out: string;
  err: string;
}

async function login(rig: OAuthRig, options: LoginOptions, auth?: Record<string, unknown>): Promise<Run> {
  let out = '';
  let err = '';
  const io: CommandIo = { out: (text) => (out += text), err: (text) => (err += text) };
  const code = await makeLoginCommand(configOf(auth), rig.ctx, { endpoints: rig.endpoints, ...options }).run([], io);
  return { code, out, err };
}

function redirectUrl(authorize: string, params: Record<string, string>): URL {
  const target = new URL(new URL(authorize).searchParams.get('redirect_uri') ?? '');
  for (const [name, value] of Object.entries(params)) target.searchParams.set(name, value);
  return target;
}

/** True when a TCP connection works. A refused or a dropped connection gives false. */
function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 1000 });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

/** A port that nothing listens on. */
async function closedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise<void>((resolve) => probe.close(() => {
    resolve();
  }));
  return port;
}

const stateOf = (authorize: string): string => new URL(authorize).searchParams.get('state') ?? '';

test('the browser starts with a small allow list of variables and no secret', async (t) => {
  const rig = await makeRig(t);
  const calls: (ExecOptions | undefined)[] = [];
  let browser: Promise<Response> | undefined;
  const ctx = {
    ...rig.ctx,
    exec: (_command: string, args: string[], options?: ExecOptions): Promise<ExecResult> => {
      calls.push(options);
      const url = args[0] ?? '';
      browser = fetch(redirectUrl(url, { code: 'code-1', state: stateOf(url) }));
      return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', timedOut: false });
    },
  };
  const allowed = {
    PATH: '/usr/bin',
    HOME: '/home/jdoe',
    DISPLAY: ':0',
    WAYLAND_DISPLAY: 'wayland-0',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/bus',
    XDG_RUNTIME_DIR: '/run/user/1',
    SystemRoot: 'C:\\Windows',
    USERPROFILE: 'C:\\Users\\jdoe',
    LANG: 'en_US.UTF-8',
  };
  const env = { ...allowed, [CLIENT_SECRET_ENV]: 'secret-1', GITHUB_TOKEN: 'ghp_x' };
  let out = '';
  const io: CommandIo = { out: (text) => (out += text), err: (text) => (out += text) };
  const command = makeLoginCommand(configOf(), ctx, { endpoints: rig.endpoints, platform: 'linux', env });
  assert.equal(await command.run([], io), 0, out);
  await browser;
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.env, allowed);
});

test('the browser shows the success page only after the token exchange worked', async (t) => {
  const rig = await makeRig(t);
  const seen = { status: 0, text: '', tokenCalls: 0 };
  const run = await login(rig, {
    openBrowser: async (url) => {
      const response = await fetch(redirectUrl(url, { code: 'code-1', state: stateOf(url) }));
      seen.status = response.status;
      seen.text = await response.text();
      seen.tokenCalls = rig.tokenBodies.length;
    },
  });
  assert.equal(run.code, 0, run.err);
  assert.equal(seen.status, 200);
  assert.match(seen.text, /The login is done/);
  assert.equal(seen.tokenCalls, 1, 'the page came after the token call');
});

test('the browser gets an error page and no success page when the token exchange fails, and the old token file stays', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  const old = JSON.stringify(fileOf(600_000));
  await writeFile(path, old);
  rig.server.addRoute({ method: 'POST', path: '/bad/token', status: 400, json: { error: 'invalid_grant' } });
  const seen = { status: 0, text: '' };
  const run = await login(rig, {
    endpoints: { ...rig.endpoints, token: `${rig.server.url}/bad/token` },
    openBrowser: async (url) => {
      const response = await fetch(redirectUrl(url, { code: 'code-1', state: stateOf(url) }));
      seen.status = response.status;
      seen.text = await response.text();
    },
  });
  assert.equal(run.code, 1);
  assert.equal(seen.status, 500);
  assert.doesNotMatch(seen.text, /login is done/);
  assert.match(seen.text, /failed/);
  assert.equal(await readFile(path, 'utf8'), old);
});

test('a token answer without an access token ends the login with exit 1 and keeps the existing token file', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  const old = JSON.stringify(fileOf(600_000));
  await writeFile(path, old);
  rig.server.addRoute({ method: 'POST', path: '/odd/token', json: { expires_in: 3600, refresh_token: 'refresh-x' } });
  const run = await login(rig, {
    endpoints: { ...rig.endpoints, token: `${rig.server.url}/odd/token` },
    openBrowser: async (url) => {
      await fetch(redirectUrl(url, { code: 'code-1', state: stateOf(url) }));
    },
  });
  assert.equal(run.code, 1);
  assert.match(run.err, /no access token/);
  assert.equal(await readFile(path, 'utf8'), old);
});

test('a token file with another schemaVersion stops the login before the browser opens and is not replaced', async (t) => {
  const rig = await makeRig(t);
  const path = tokenFilePath(rig.ctx);
  const newer = JSON.stringify({ ...fileOf(600_000), schemaVersion: 2 });
  await writeFile(path, newer);
  let opened = false;
  const run = await login(rig, { openBrowser: () => { opened = true; return Promise.resolve(); } });
  assert.equal(run.code, 1);
  assert.match(run.err, /schemaVersion 2/);
  assert.equal(opened, false);
  assert.equal(rig.tokenBodies.length, 0);
  assert.equal(await readFile(path, 'utf8'), newer);
});

test('the callback server listens on 127.0.0.1 only and is closed after the login', async (t) => {
  const rig = await makeRig(t);
  let port = 0;
  let host = '';
  let reachableLocal = false;
  const exposed: string[] = [];
  const run = await login(rig, {
    openBrowser: async (url) => {
      const target = redirectUrl(url, { code: 'code-1', state: stateOf(url) });
      host = target.hostname;
      port = Number(target.port);
      reachableLocal = await reachable('127.0.0.1', port);
      const control = await closedPort();
      for (const list of Object.values(networkInterfaces())) {
        for (const address of list ?? []) {
          if (address.family !== 'IPv4' || address.internal) continue;
          // A VPN interface can accept a connection on any port. Such an address says nothing about the server.
          if (!(await reachable(address.address, control)) && (await reachable(address.address, port))) exposed.push(address.address);
        }
      }
      await fetch(target);
    },
  });
  assert.equal(run.code, 0, run.err);
  assert.equal(host, '127.0.0.1');
  assert.ok(port > 0);
  assert.equal(reachableLocal, true, 'the helper can reach the server');
  assert.deepEqual(exposed, []);
  assert.equal(await reachable('127.0.0.1', port), false, 'the server is closed after the login');
  await new Promise<void>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => {
        resolve();
      });
    });
  });
});

test('a busy callback port gives a plain permanent message that names callbackPort', async (t) => {
  const rig = await makeRig(t);
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    blocker.close();
  });
  const address = blocker.address();
  assert.ok(address !== null && typeof address === 'object');
  let opened = false;
  const run = await login(rig, { openBrowser: () => { opened = true; return Promise.resolve(); } }, { ...OAUTH, callbackPort: address.port });
  assert.equal(run.code, 1);
  assert.match(run.err, new RegExp(`port ${String(address.port)} is busy`));
  assert.match(run.err, /callbackPort/);
  assert.doesNotMatch(run.err, /EADDRINUSE/);
  assert.equal(opened, false);
});

test('a login that works never writes a token or the client secret to ctx.logs, out or err', async (t) => {
  const rig = await makeRig(t);
  const run = await login(rig, {
    openBrowser: async (url) => {
      await fetch(redirectUrl(url, { code: 'code-1', state: stateOf(url) }));
    },
  });
  assert.equal(run.code, 0, run.err);
  assert.doesNotMatch(JSON.stringify(rig.ctx.logs) + run.out + run.err, /access-1|refresh-1|secret-1/);
});

test('the command ends when the browser closes the connection before the token answer', { timeout: 20_000 }, async (t) => {
  const rig = await makeRig(t);
  rig.server.addRoute({ method: 'POST', path: '/slow/token', delayMs: 300, json: { access_token: 'access-1', expires_in: 3600, refresh_token: 'refresh-1' } });
  const run = await login(rig, {
    endpoints: { ...rig.endpoints, token: `${rig.server.url}/slow/token` },
    openBrowser: async (url) => {
      const target = redirectUrl(url, { code: 'code-1', state: stateOf(url) });
      const socket = connect(Number(target.port), '127.0.0.1', () => {
        socket.write(`GET ${target.pathname}${target.search} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`);
      });
      socket.on('error', () => undefined);
      // The tab is closed while the login asks for the tokens.
      while (rig.server.requestsTo('POST', '/slow/token').length === 0) await delay(10);
      socket.destroy();
    },
  });
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /Logged in/);
});
