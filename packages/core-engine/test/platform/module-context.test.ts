import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { delimiter, dirname, join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { Clock } from '@railhand/core-api';
import { blockExternalFetch, fixedClock, startFakeHttp, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { createModuleContext } from '../../src/platform/module-context.ts';
import type { ModuleContextDeps } from '../../src/platform/module-context.ts';
import { assertKeychainSupported, findKeychainKeys } from '../../src/platform/secrets.ts';

interface Rig {
  deps: ModuleContextDeps;
  clock: FixedClock;
  sleeps: number[];
  lines: string[];
  masker: Masker;
}

/** A clock that records each sleep and ends it at once, so retries run fast. */
async function rig(t: Parameters<typeof tempDir>[0], extra: Partial<ModuleContextDeps> = {}): Promise<Rig> {
  const base = fixedClock('2026-10-28T10:00:00Z');
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => base.now(),
    sleep: (ms) => {
      sleeps.push(ms);
      base.advance(ms);
      return Promise.resolve();
    },
  };
  const lines: string[] = [];
  const masker = new Masker();
  const logger = createLogger({ clock, masker, stdout: (line) => lines.push(line) });
  const workDir = await tempDir(t);
  return { deps: { mode: 'local', workDir, clock, logger, masker, env: {}, ...extra }, clock: base, sleeps, lines, masker };
}

test('TC-832 dataDir exists, the logger masks and error() uses the module id', async (t) => {
  const r = await rig(t);
  const ctx = await createModuleContext('github', r.deps);
  assert.equal(ctx.dataDir, join(r.deps.workDir, 'modules', 'github'));
  assert.ok((await stat(ctx.dataDir)).isDirectory());
  ctx.logger.info('call with Bearer abc123');
  const line = JSON.parse(r.lines[0] ?? '') as Record<string, unknown>;
  assert.equal(line.msg, 'call with Bearer ***');
  assert.equal(line.module, 'github');
  const error = ctx.error('permanent', 'nope', { a: 1 });
  assert.ok(error instanceof OrchError);
  assert.equal(error.system, 'github');
  assert.equal(ctx.mode, 'local');
  const bad = ctx.records.parseStoryRecord({ schemaVersion: 2 });
  assert.ok(bad instanceof OrchError);
  assert.equal(ctx.paths.expand('~/x'), join(ctx.paths.home, 'x'));
  await assert.rejects(createModuleContext('../evil', r.deps), { name: 'OrchError' });
});

test('TC-1842 ctx.paths.hideHome writes the home folder of this computer as ~', async (t) => {
  const ctx = await createModuleContext('atlassian', (await rig(t)).deps);
  assert.equal(ctx.paths.hideHome(`Read ${join(ctx.paths.home, 'notes.md')}`), `Read ${join('~', 'notes.md')}`);
});

test('TC-832 http.json retries 503, 503, 200 with waits of 1 s and 2 s, and 429 with Retry-After 2 three times', async (t) => {
  const restore = blockExternalFetch();
  t.after(restore);
  const server = await startFakeHttp(
    [
      { method: 'GET', path: '/flaky', sequence: [{ status: 503 }, { status: 503 }, { status: 200, json: { ok: true } }] },
      { method: 'GET', path: '/limited', status: 429, headers: { 'Retry-After': '2' } },
    ],
    t,
  );
  const r = await rig(t);
  const ctx = await createModuleContext('github', r.deps);
  assert.deepEqual(await ctx.http.json(`${server.url}/flaky`), { ok: true });
  assert.deepEqual(r.sleeps, [1000, 2000]);
  assert.equal(server.requestsTo('GET', '/flaky').length, 3);
  r.sleeps.length = 0;
  await assert.rejects(ctx.http.json(`${server.url}/limited`), (error: unknown) => {
    assert.ok(error instanceof OrchError);
    assert.equal(error.kind, 'transient');
    assert.equal(error.system, 'github');
    assert.equal(error.httpStatus, 429);
    return true;
  });
  assert.deepEqual(r.sleeps, [2000, 2000, 2000]);
  assert.equal(server.requestsTo('GET', '/limited').length, 4);
});

test('http retries option: 0 sends a failing POST once, 1 retries once, and the default still retries a GET three times', async (t) => {
  const restore = blockExternalFetch();
  t.after(restore);
  const server = await startFakeHttp(
    [
      { method: 'POST', path: '/once', status: 502 },
      { method: 'POST', path: '/twice', status: 502 },
      { method: 'GET', path: '/down', status: 502 },
    ],
    t,
  );
  const r = await rig(t);
  const ctx = await createModuleContext('github', r.deps);
  await assert.rejects(ctx.http.json(`${server.url}/once`, { method: 'POST', body: '{}', retries: 0 }), (error: unknown) => {
    assert.ok(error instanceof OrchError);
    assert.equal(error.kind, 'transient');
    assert.equal(error.httpStatus, 502);
    return true;
  });
  assert.equal(server.requestsTo('POST', '/once').length, 1);
  assert.deepEqual(r.sleeps, []);
  await assert.rejects(ctx.http.text(`${server.url}/twice`, { method: 'POST', retries: 1 }));
  assert.equal(server.requestsTo('POST', '/twice').length, 2);
  await assert.rejects(ctx.http.text(`${server.url}/down`));
  assert.equal(server.requestsTo('GET', '/down').length, 4);
});

test('TC-832 http does not retry a permanent error, waits at most 60 s, and text and request work', async (t) => {
  const restore = blockExternalFetch();
  t.after(restore);
  const server = await startFakeHttp(
    [
      { method: 'GET', path: '/missing', status: 404, body: 'x' },
      { method: 'GET', path: '/slow', sequence: [{ status: 429, headers: { 'Retry-After': '60' } }, { status: 200, body: 'fine' }] },
      { method: 'POST', path: '/echo', reply: (request) => ({ status: 200, body: request.body }) },
    ],
    t,
  );
  const r = await rig(t);
  const ctx = await createModuleContext('m', r.deps);
  await assert.rejects(ctx.http.text(`${server.url}/missing?token=secret1`), (error: unknown) => {
    assert.ok(error instanceof OrchError);
    assert.equal(error.kind, 'permanent');
    assert.ok(!error.message.includes('secret1'));
    return true;
  });
  assert.deepEqual(r.sleeps, []);
  assert.equal(await ctx.http.text(`${server.url}/slow`), 'fine');
  assert.deepEqual(r.sleeps, [60_000]);
  const response = await ctx.http.request(`${server.url}/echo`, { method: 'POST', body: 'hello' });
  assert.equal(await response.text(), 'hello');
});

test('TC-832 a wait of more than 60 s is not served inside the call, the error keeps the full wait for the Team Lead', async (t) => {
  const restore = blockExternalFetch();
  t.after(restore);
  const server = await startFakeHttp([{ method: 'GET', path: '/long', status: 403, headers: { 'x-ratelimit-remaining': '0', 'Retry-After': '600' } }], t);
  const r = await rig(t);
  const ctx = await createModuleContext('github', r.deps);
  await assert.rejects(ctx.http.json(`${server.url}/long`), (error: unknown) => {
    assert.ok(error instanceof OrchError);
    assert.equal(error.kind, 'transient');
    assert.equal(error.httpStatus, 403);
    assert.equal(error.retryAfterMs, 600_000);
    return true;
  });
  assert.deepEqual(r.sleeps, []);
  assert.equal(server.requestsTo('GET', '/long').length, 1);
});

test('TC-832 a network failure is a transient error and is retried 3 times', async (t) => {
  const r = await rig(t);
  const ctx = await createModuleContext('m', r.deps);
  await assert.rejects(ctx.http.json('http://127.0.0.1:1/never', { timeoutMs: 500 }), (error: unknown) => {
    assert.ok(error instanceof OrchError);
    assert.equal(error.kind, 'transient');
    return true;
  });
  assert.deepEqual(r.sleeps, [1000, 2000, 4000]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(ctx.http.json('http://127.0.0.1:1/never', { signal: controller.signal }));
  assert.equal(r.sleeps.length, 3);
});

test('TC-833 secrets.get reads the variable for an Env key and registers the value for masking', async (t) => {
  const r = await rig(t, { env: { X: 'abc-secret-value', EMPTY: '' } });
  const ctx = await createModuleContext('m', r.deps);
  assert.equal(await ctx.secrets.get('X'), 'abc-secret-value');
  assert.equal(await ctx.secrets.get('EMPTY'), undefined);
  assert.equal(await ctx.secrets.get('UNSET_VARIABLE'), undefined);
  ctx.logger.info('the value is abc-secret-value');
  assert.equal((JSON.parse(r.lines[0] ?? '') as { msg: string }).msg, 'the value is ***');
});

test('TC-833 a keychain entry is read with security on macOS and secret-tool on Linux', async (t) => {
  const calls: string[][] = [];
  const run = (command: string, args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> => {
    calls.push([command, ...args]);
    return Promise.resolve({ exitCode: args.includes('missing') ? 1 : 0, stdout: 'kc-value\n', stderr: '', timedOut: false });
  };
  const mac = await createModuleContext('m', (await rig(t, { platform: 'darwin', runCommand: run })).deps);
  assert.equal(await mac.secrets.get('keychain:my-entry'), 'kc-value');
  assert.deepEqual(calls[0], ['security', 'find-generic-password', '-w', '-s', 'my-entry']);
  const linux = await createModuleContext('m', (await rig(t, { platform: 'linux', runCommand: run })).deps);
  assert.equal(await linux.secrets.get('keychain:other'), 'kc-value');
  assert.deepEqual(calls[1], ['secret-tool', 'lookup', 'service', 'other']);
  assert.equal(await linux.secrets.get('keychain:missing'), undefined);
  assert.equal(await linux.secrets.get('NOT_SET_ANYWHERE'), undefined, 'an unset variable never reads the keychain');
  assert.equal(calls.length, 3);
});

test('TC-833 a Keychain key on win32 fails the start with the message of AC-812.3', async (t) => {
  const message = 'keychain not supported on Windows, use an environment variable';
  assert.deepEqual(findKeychainKeys({ github: { tokenEnv: 'X', tokenKeychain: 'entry' }, list: [{ apiKeychain: 'y' }], empty: { tokenKeychain: '' } }), ['github.tokenKeychain', 'list.0.apiKeychain']);
  assert.throws(() => {
    assertKeychainSupported({ tokenKeychain: 'entry' }, 'win32');
  }, { name: 'OrchError', kind: 'permanent', message: new RegExp(message) });
  assert.doesNotThrow(() => {
    assertKeychainSupported({ tokenKeychain: 'entry' }, 'linux');
  });
  assert.doesNotThrow(() => {
    assertKeychainSupported({ tokenEnv: 'X' }, 'win32');
  });
  const r = await rig(t, { platform: 'win32', env: { X: 'abc-secret-value' } });
  const ctx = await createModuleContext('m', r.deps);
  assert.equal(await ctx.secrets.get('X'), 'abc-secret-value');
  assert.equal(await ctx.secrets.get('NOT_SET'), undefined);
  await assert.rejects(ctx.secrets.get('keychain:entry'), { name: 'OrchError', message: new RegExp(message) });
  assert.ok(r.masker.values.includes('abc-secret-value'));
});

test('ctx.isOrchError tells an OrchError from other values', async (t) => {
  const ctx = await createModuleContext('github', (await rig(t)).deps);
  assert.equal(ctx.isOrchError(ctx.error('permanent', 'x')), true);
  assert.equal(ctx.isOrchError(new Error('x')), false);
  assert.equal(ctx.isOrchError(null), false);
  assert.equal(ctx.isOrchError('x'), false);
});

test('ctx.fs.writeFileAtomic writes a string or bytes, makes the folder and sets the mode', async (t) => {
  const ctx = await createModuleContext('github', (await rig(t)).deps);
  const text = join(ctx.dataDir, 'a', 'b', 'text.txt');
  await ctx.fs.writeFileAtomic(text, 'one');
  await ctx.fs.writeFileAtomic(text, 'two');
  assert.equal(await readFile(text, 'utf8'), 'two');
  const bytes = join(ctx.dataDir, 'blob.bin');
  await ctx.fs.writeFileAtomic(bytes, new Uint8Array([1, 13, 10, 2]), { mode: 0o600 });
  assert.deepEqual([...(await readFile(bytes))], [1, 13, 10, 2]);
  if (process.platform !== 'win32') assert.equal((await stat(bytes)).mode & 0o777, 0o600);
});

const PRINT_ENV = ['-e', 'console.log(JSON.stringify(Object.keys(process.env)))'];

/** The names of the variables that a program started by `ctx.exec` can see. */
async function visibleEnv(r: Rig, options?: { env?: Record<string, string> }): Promise<string[]> {
  const ctx = await createModuleContext('claude-code', r.deps);
  const result = await ctx.exec(process.execPath, PRINT_ENV, options);
  assert.equal(result.exitCode, 0);
  return JSON.parse(result.stdout) as string[];
}

test('TC-846 exec without env gives the program a short allowlist and no secret', async (t) => {
  const env = { PATH: '/usr/bin', HOME: '/home/jdoe', LANG: 'C', GITHUB_TOKEN: 'secret', ANTHROPIC_API_KEY: 'key', RAILHAND_GITHUB_TOKEN: 'x', OTHER: '1' };
  const names = await visibleEnv(await rig(t, { env }));
  assert.ok(names.includes('PATH') && names.includes('HOME') && names.includes('LANG'));
  for (const hidden of ['GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'RAILHAND_GITHUB_TOKEN', 'OTHER']) assert.ok(!names.includes(hidden), `${hidden} must not reach the program`);
});

test('TC-846 exec with an env of the module uses that env and adds nothing', async (t) => {
  const names = await visibleEnv(await rig(t, { env: { PATH: '/usr/bin', HOME: '/home/jdoe' } }), { env: { ONLY_THIS: '1' } });
  assert.ok(names.includes('ONLY_THIS'));
  assert.ok(!names.includes('HOME'));
});

test('TC-846 a program that starts with env node can run without an env of the module', { skip: process.platform === 'win32' ? 'a script with a shebang line does not run on Windows' : false }, async (t) => {
  const r = await rig(t, { env: { PATH: `${dirname(process.execPath)}${delimiter}/usr/bin${delimiter}/bin` } });
  const script = join(r.deps.workDir, 'shim-cli');
  await writeFile(script, '#!/usr/bin/env node\nconsole.log("shim 1.0");\n', { mode: 0o755 });
  const result = await (await createModuleContext('copilot-cli', r.deps)).exec(script, ['--version']);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'shim 1.0');
});

test('TC-868 the module context gives the mask of the core, so a module can mask a text before it cuts it', async (t) => {
  const r = await rig(t);
  r.masker.register('tok-3f9a1c7e5b2d8a4f');
  const ctx = await createModuleContext('github', r.deps);
  assert.equal(ctx.mask?.('a tok-3f9a1c7e5b2d8a4f b'), 'a *** b');
});

/**
 * A TCP server that answers HTTP. For the first `failures` requests of each path it sends the headers and only a part of
 * the body, then it drops the connection or stays silent. `node:http` is not allowed here.
 */
async function brokenBody(t: TestContext, failures: number, how: 'drop' | 'stall'): Promise<{ url: string; requests: Map<string, number> }> {
  const requests = new Map<string, number>();
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('data', (data) => {
      const path = data.toString().split(' ')[1] ?? '';
      const count = (requests.get(path) ?? 0) + 1;
      requests.set(path, count);
      const head = 'HTTP/1.1 200 OK\r\ncontent-length: 11\r\nconnection: close\r\n\r\n';
      if (count > failures) socket.end(`${head}{"ok":true}`);
      else if (how === 'drop') socket.end(`${head}{"ok"`);
      else socket.write(`${head}{"ok"`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return { url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, requests };
}

test('TC-832 a connection that drops or stalls in the body is a transient error and is retried', async (t) => {
  const ctx = await createModuleContext('github', (await rig(t)).deps);
  for (const how of ['drop', 'stall'] as const) {
    const server = await brokenBody(t, 2, how);
    const init = how === 'stall' ? { timeoutMs: 1000 } : {};
    assert.deepEqual(await ctx.http.json(`${server.url}/json`, init), { ok: true }, how);
    assert.equal(await ctx.http.text(`${server.url}/text`, init), '{"ok":true}', how);
    const response = await ctx.http.request(`${server.url}/request`, init);
    assert.deepEqual([response.url, await response.text()], [`${server.url}/request`, '{"ok":true}'], how);
    assert.deepEqual([...server.requests.values()], [3, 3, 3], how);
  }
});

test('TC-832 a complete answer that is not JSON is permanent, and a body that always breaks gives a transient error', async (t) => {
  const r = await rig(t);
  const ctx = await createModuleContext('github', r.deps);
  const server = await brokenBody(t, 100, 'drop');
  await assert.rejects(ctx.http.text(`${server.url}/always`), { name: 'OrchError', kind: 'transient' });
  assert.equal(server.requests.get('/always'), 4);
  const fake = await startFakeHttp([{ method: 'GET', path: '/html', status: 200, body: '<html>' }], t);
  await assert.rejects(ctx.http.json(`${fake.url}/html`), { name: 'OrchError', kind: 'permanent', message: /is not valid JSON/ });
  assert.equal(fake.requestsTo('GET', '/html').length, 1);
});

test('TC-1229 the error of a 403 answer has the start of its text with secrets masked, and other errors have none', async (t) => {
  t.after(blockExternalFetch());
  const server = await startFakeHttp(
    [
      { method: 'GET', path: '/forbidden', status: 403, body: `secondary rate limit for s3cret-token ${'x'.repeat(600)}` },
      { method: 'GET', path: '/missing', status: 404, body: 'Not Found' },
    ],
    t,
  );
  const r = await rig(t);
  r.masker.register('s3cret-token');
  const ctx = await createModuleContext('github', r.deps);
  await assert.rejects(ctx.http.text(`${server.url}/forbidden`), (error: unknown) => {
    assert.ok(error instanceof OrchError);
    const text = error.details?.responseText;
    assert.ok(typeof text === 'string');
    assert.ok(text.startsWith('secondary rate limit for *** x'));
    assert.equal(text.length, 500);
    return true;
  });
  await assert.rejects(ctx.http.text(`${server.url}/missing`), (error: unknown) => error instanceof OrchError && error.details === undefined);
});
