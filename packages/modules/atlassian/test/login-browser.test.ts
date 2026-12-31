import assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { CommandIo } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { makeLoginCommand } from '../src/commands/login.ts';
import provider from '../src/index.ts';
import { CLIENT_ID_ENV, CLIENT_SECRET_ENV, fakeStart, makeRig, SITE, type StartCall } from './oauth-rig.ts';

const OAUTH = { method: 'oauth2-3lo', clientIdEnv: CLIENT_ID_ENV, clientSecretEnv: CLIENT_SECRET_ENV, callbackPort: 0 };
const CONFIG = provider.configSchema.parse({ atlassian: { siteUrl: SITE, auth: OAUTH } });

/** Collects the output of the command. */
function sink(): { io: CommandIo; out: () => string; err: () => string } {
  let out = '';
  let err = '';
  return { io: { out: (text) => (out += text), err: (text) => (err += text) }, out: () => out, err: () => err };
}

/** Plays the person: finds the authorize URL in the output and calls the callback with a code. */
async function allowAccess(out: () => string): Promise<void> {
  let found: string | undefined;
  while ((found = /(http:\/\/127\.0\.0\.1\S+\/authorize\S+)/.exec(out())?.[1]) === undefined) await delay(5);
  const url = new URL(found);
  const target = new URL(url.searchParams.get('redirect_uri') ?? '');
  target.searchParams.set('code', 'code-1');
  target.searchParams.set('state', url.searchParams.get('state') ?? '');
  await fetch(target);
}

/** The ID of the process that plays the browser, once the fake `xdg-open` has written it. */
async function browserPid(file: string): Promise<number> {
  for (;;) {
    const pid = Number(await readFile(file, 'utf8').catch(() => ''));
    if (pid > 0) return pid;
    await delay(10);
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Runs the login on Linux with a fake `xdg-open` that has these lines, plays the person, and gives the browser process. */
async function loginWithXdgOpen(t: TestContext, lines: string[]): Promise<{ code: number; err: string; pid: number; execCalls: number }> {
  const rig = await makeRig(t);
  const dir = await tempDir(t);
  const pidFile = join(dir, 'browser.pid');
  await writeFile(join(dir, 'xdg-open'), ['#!/bin/sh', ...lines, ''].join('\n'));
  await chmod(join(dir, 'xdg-open'), 0o755);
  let execCalls = 0;
  const ctx = { ...rig.ctx, exec: (...call: Parameters<typeof rig.ctx.exec>) => { execCalls += 1; return rig.ctx.exec(...call); } };
  const output = sink();
  const command = makeLoginCommand(CONFIG, ctx, { endpoints: rig.endpoints, platform: 'linux', env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir } });
  const pending = command.run([], output.io);
  const pid = await browserPid(pidFile);
  t.after(() => {
    if (alive(pid)) process.kill(pid, 'SIGKILL');
  });
  await allowAccess(output.out);
  return { code: await pending, err: output.err(), pid, execCalls };
}

const SKIP = process.platform === 'win32' && 'needs a POSIX shell script and process groups';

/** The login ends well, the browser still runs, and `ctx.exec`, which stops the process group of its program, was not used. */
async function assertBrowserStaysOpen(t: TestContext, xdgOpen: string[]): Promise<void> {
  const run = await loginWithXdgOpen(t, xdgOpen);
  assert.equal(run.code, 0, run.err);
  assert.equal(run.err, '');
  assert.equal(alive(run.pid), true, 'the browser was stopped');
  assert.equal(run.execCalls, 0);
}

test('TC-1833 on Linux the browser stays open when xdg-open runs the browser itself and ends only with it', { skip: SKIP }, async (t) => {
  await assertBrowserStaysOpen(t, ['echo $$ > "$HOME/browser.pid"', 'exec sleep 60']);
});

test('TC-1833 on Linux the browser stays open when xdg-open starts the browser in the background and ends', { skip: SKIP }, async (t) => {
  await assertBrowserStaysOpen(t, ['sleep 60 &', 'echo $! > "$HOME/browser.pid"']);
});

test('TC-1833 on Linux the login does not wait for the end of xdg-open', async (t) => {
  const rig = await makeRig(t);
  const calls: StartCall[] = [];
  const output = sink();
  // The program never ends, as an `xdg-open` that runs the browser.
  const command = makeLoginCommand(CONFIG, rig.ctx, { endpoints: rig.endpoints, platform: 'linux', env: {}, start: fakeStart(calls, undefined) });
  const pending = command.run([], output.io);
  await allowAccess(output.out);
  assert.equal(await pending, 0, output.err());
  assert.equal(output.err(), '');
  assert.deepEqual(calls.map((call) => [call.command, call.options.detached, call.options.stdio]), [['xdg-open', true, 'ignore']]);
});

test('TC-1833 on Linux a missing xdg-open gives the hint and the login goes on', async (t) => {
  const rig = await makeRig(t);
  const output = sink();
  const command = makeLoginCommand(CONFIG, rig.ctx, { endpoints: rig.endpoints, platform: 'linux', env: { PATH: await tempDir(t) } });
  const pending = command.run([], output.io);
  while (output.err() === '') await delay(5);
  assert.match(output.err(), /The browser did not open \(spawn xdg-open ENOENT\)\. Open the URL by hand\./);
  await allowAccess(output.out);
  assert.equal(await pending, 0);
});
