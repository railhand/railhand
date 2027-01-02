import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { isOrchError } from '@railhand/core-api';
import { blockExternalFetch, buildIncident, buildNotification, CallLog, runGit, startFakeHttp, testModuleContext } from '../src/index.ts';

test('TC-906 blockExternalFetch throws for hosts other than 127.0.0.1 and restores fetch', async (t) => {
  const server = await startFakeHttp([{ method: 'GET', path: '/ok', json: { ok: true } }], t);
  const original = globalThis.fetch;
  const restore = blockExternalFetch();
  try {
    await assert.rejects(fetch('https://github.yourcompany.example/api'), /github\.yourcompany\.example/);
    await assert.rejects(fetch(new URL('https://yourcompany.atlassian.net/rest')), /blocked/);
    await assert.rejects(fetch(new Request('https://example.org/x')), /example\.org/);
    await assert.rejects(fetch('http://localhost:1/x'), /localhost/);
    assert.equal((await fetch(`${server.url}/ok`)).status, 200);
    assert.equal((await fetch(new URL(`${server.url}/ok`))).status, 200);
  } finally {
    restore();
  }
  assert.equal(globalThis.fetch, original);
});

test('TC-906 CallLog records calls and filters them by method', () => {
  const log = new CallLog();
  log.record('a', 1);
  log.record('b');
  log.record('a', 2);
  assert.deepEqual(log.methods, ['a', 'b', 'a']);
  assert.equal(log.of('a').length, 2);
  assert.equal(log.of().length, 3);
  assert.deepEqual(log.of('a')[1]?.args, [2]);
});

test('TC-904 runGit gives the output and fails with an OrchError that has the error text', async () => {
  assert.match(await runGit(['--version']), /^git version/);
  await assert.rejects(runGit(['no-such-command']), (error: unknown) => isOrchError(error) && error.kind === 'permanent' && error.message.includes('no-such-command'));
});

test('TC-901 builders make valid test data', () => {
  assert.equal(buildNotification({ kind: 'blocked' }).kind, 'blocked');
  assert.equal(buildIncident({ step: 'implement-part' }).step, 'implement-part');
});

test('TC-906 testModuleContext uses the fake server, the secrets, the clock and exec', async (t) => {
  const server = await startFakeHttp(
    [
      { method: 'GET', path: '/json', json: { a: 1 } },
      { method: 'GET', path: '/text', body: 'plain' },
      { method: 'GET', path: '/limited', status: 429, headers: { 'retry-after': '3' } },
    ],
    t,
  );
  const ctx = await testModuleContext({ moduleId: 'demo', secrets: { TOKEN: 'abc', EMPTY: '' } });
  assert.deepEqual(await ctx.http.json(`${server.url}/json`), { a: 1 });
  assert.equal(await ctx.http.text(`${server.url}/text`), 'plain');
  assert.equal((await ctx.http.request(`${server.url}/json`)).status, 200);
  await assert.rejects(ctx.http.json(`${server.url}/limited`), (error: unknown) => isOrchError(error) && error.kind === 'transient' && error.retryAfterMs === 3000 && error.system === 'demo');
  assert.equal(await ctx.secrets.get('TOKEN'), 'abc');
  assert.equal(await ctx.secrets.get('EMPTY'), undefined);
  assert.equal(await ctx.secrets.get('MISSING'), undefined);
  assert.equal(ctx.mode, 'local');
  assert.equal(ctx.clock.now().toISOString(), '2026-10-28T10:00:00.000Z');
  const error = ctx.error('agent', 'boom', { a: 1 });
  assert.equal(error.system, 'demo');
  assert.deepEqual(error.details, { a: 1 });
  assert.equal(ctx.error('agent', 'plain').details, undefined);
  ctx.logger.info('hello', { x: 1 });
  ctx.logger.warn('careful');
  assert.deepEqual(ctx.logs.map((entry) => entry.level), ['info', 'warn']);
  assert.ok(ctx.records.parseStoryRecord({}) instanceof Error);
  assert.equal(ctx.paths.expand('/a/b'), '/a/b');
  assert.equal(ctx.paths.expand('~/x'), `${ctx.paths.home}/x`);
  assert.ok(ctx.dataDir.length > 0);
  const result = await ctx.exec(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err\\n")'], { env: {} });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, 'out');
  const lines: string[] = [];
  await ctx.exec(process.execPath, ['-e', 'console.log("l1")'], { onLine: (line, stream) => lines.push(`${stream}:${line}`) });
  assert.deepEqual(lines, ['stdout:l1']);
  const echoed = await ctx.exec(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { input: 'in' });
  assert.equal(echoed.stdout, 'in');
  const slow = await ctx.exec(process.execPath, ['-e', 'setTimeout(() => undefined, 30000)'], { timeoutMs: 100 });
  assert.equal(slow.timedOut, true);
  await assert.rejects(ctx.exec('no-such-program-for-the-test', []), (e: unknown) => isOrchError(e));
});

test('TC-906 testModuleContext exec gives each line while the program runs and stops on abort', async () => {
  const ctx = await testModuleContext();
  const seen: string[] = [];
  const controller = new AbortController();
  const script = 'console.log("first"); setTimeout(() => undefined, 30000)';
  const running = ctx.exec(process.execPath, ['-e', script], {
    signal: controller.signal,
    timeoutMs: 20_000,
    onLine: (line) => {
      seen.push(line);
      controller.abort();
    },
  });
  const result = await running;
  assert.deepEqual(seen, ['first']);
  assert.equal(result.timedOut, false);
  assert.notEqual(result.exitCode, 0);
  const late = await ctx.exec(process.execPath, ['-e', 'console.log("never")'], { signal: AbortSignal.abort() });
  assert.deepEqual({ exitCode: late.exitCode, stdout: late.stdout }, { exitCode: -1, stdout: '' });
});

test('testModuleContext exec stops a program that writes nothing for stallMs and keeps one that writes', async () => {
  const ctx = await testModuleContext();
  // A silent program stalls however slow the computer is, so this limit can be short. The busy program below needs a long one.
  const silent = await ctx.exec(process.execPath, ['-e', 'setTimeout(() => undefined, 30000)'], { stallMs: 300, timeoutMs: 20_000 });
  assert.equal(silent.stalled, true);
  assert.equal(silent.timedOut, false);
  assert.notEqual(silent.exitCode, 0);
  const script = 'let n=0;process.stdout.write("x\\n");const t=setInterval(()=>{process.stdout.write("x\\n");if(++n===20){clearInterval(t)}},200)';
  const busy = await ctx.exec(process.execPath, ['-e', script], { stallMs: 3000, timeoutMs: 20_000 });
  assert.equal(busy.exitCode, 0);
  assert.equal(busy.stalled, false);
});

test('testModuleContext has isOrchError and fs.writeFileAtomic', async () => {
  const ctx = await testModuleContext({ moduleId: 'demo' });
  assert.equal(ctx.isOrchError(ctx.error('permanent', 'x')), true);
  assert.equal(ctx.isOrchError(new Error('x')), false);
  assert.equal(ctx.isOrchError(null), false);
  const file = join(ctx.dataDir, 'deep', 'f.bin');
  await ctx.fs.writeFileAtomic(file, 'one');
  await ctx.fs.writeFileAtomic(file, new Uint8Array([1, 13, 10, 2]), { mode: 0o600 });
  assert.deepEqual([...(await readFile(file))], [1, 13, 10, 2]);
  assert.deepEqual(await readdir(join(ctx.dataDir, 'deep')), ['f.bin']);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('TC-906 testModuleContext masks the secrets of the options, as the module context of the core does', async () => {
  const ctx = await testModuleContext({ moduleId: 'demo', secrets: { TOKEN: 'tok-3f9a1c7e5b2d8a4f', EMPTY: '' } });
  assert.equal(ctx.mask?.('a tok-3f9a1c7e5b2d8a4f b'), 'a *** b');
});

/** Runs until a test ends it, but never longer than 30 s, so a broken `exec` cannot leave it behind. */
const LONG_PROGRAM = 'setTimeout(() => undefined, 30000)';

test('testModuleContext exec with timeoutMs ends when a grandchild holds stdout', async () => {
  const ctx = await testModuleContext();
  const script = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(LONG_PROGRAM)}], { stdio: "inherit" }); ${LONG_PROGRAM}`;
  const before = Date.now();
  const result = await ctx.exec(process.execPath, ['-e', script], { timeoutMs: 1000 });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - before < 20_000, 'the call waited for the grandchild');
});

test('testModuleContext exec stops a program that ignores SIGTERM and sets only stalled', { skip: process.platform === 'win32' && 'Windows has no SIGTERM, taskkill /F always stops the program' }, async () => {
  const ctx = await testModuleContext();
  const script = 'process.on("SIGTERM", () => undefined); setTimeout(() => undefined, 8000)';
  // The time limit ends between the polite stop and the hard stop.
  const result = await ctx.exec(process.execPath, ['-e', script], { stallMs: 1000, timeoutMs: 1200 });
  assert.deepEqual({ exitCode: result.exitCode, timedOut: result.timedOut, stalled: result.stalled }, { exitCode: -1, timedOut: false, stalled: true });
});

test('testModuleContext exec without env finds node on PATH and passes no other variable', async (t) => {
  process.env.TESTKIT_FAKE_TOKEN = 'not-a-real-token';
  t.after(() => {
    delete process.env.TESTKIT_FAKE_TOKEN;
  });
  const ctx = await testModuleContext();
  const result = await ctx.exec('node', ['-e', 'process.stdout.write(process.env.TESTKIT_FAKE_TOKEN ?? "unset")']);
  assert.deepEqual({ exitCode: result.exitCode, stdout: result.stdout }, { exitCode: 0, stdout: 'unset' });
});

/** True for the error that the core gives for a failed HTTP call of the module `demo`. */
const httpError =
  (kind: 'transient' | 'permanent') =>
  (error: unknown): boolean =>
    isOrchError(error) && error.kind === kind && error.system === 'demo';

test('testModuleContext http gives the errors of the core', async (t) => {
  const server = await startFakeHttp(
    [
      { method: 'GET', path: '/not-json', body: '<html>' },
      { method: 'GET', path: '/slow', delayMs: 500, json: {} },
      { method: 'GET', path: '/denied', status: 401 },
    ],
    t,
  );
  // A server that ends each connection at once, so `fetch` fails as for a network error.
  const broken = createNetServer((socket) => {
    socket.destroy();
  });
  await new Promise<void>((resolve) => broken.listen(0, '127.0.0.1', resolve));
  t.after(() => broken.close());
  const address = broken.address();
  const brokenUrl = `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : '')}/x`;
  const ctx = await testModuleContext({ moduleId: 'demo' });

  await assert.rejects(ctx.http.json(brokenUrl), httpError('transient'));
  await assert.rejects(ctx.http.json(`${server.url}/slow`, { timeoutMs: 50 }), httpError('transient'));
  await assert.rejects(ctx.http.json(`${server.url}/slow`, { timeoutMs: 50, signal: new AbortController().signal }), httpError('transient'));
  await assert.rejects(ctx.http.json(`${server.url}/not-json`), httpError('permanent'));
  await assert.rejects(ctx.http.text(`${server.url}/denied?token=not-a-real-token#part`), { message: `HTTP 401 from ${server.url}/denied` });
  await assert.rejects(ctx.http.text(`${server.url}/slow`, { signal: AbortSignal.abort() }), (error: unknown) => !isOrchError(error));
});

test('testModuleContext fs.writeFileAtomic takes writes to one file at the same time', async () => {
  const ctx = await testModuleContext();
  const file = join(ctx.dataDir, 'cache', 'token.json');
  await Promise.all(Array.from({ length: 20 }, (_, index) => ctx.fs.writeFileAtomic(file, `write ${String(index)}`)));
  assert.match(await readFile(file, 'utf8'), /^write \d+$/);
  assert.deepEqual(await readdir(join(ctx.dataDir, 'cache')), ['token.json']);
});

test('TC-1229 the test context gives the text of a 403 answer in the error, as the core does', async (t) => {
  const server = await startFakeHttp([{ method: 'GET', path: '/forbidden', status: 403, body: `secondary rate limit for abc ${'x'.repeat(600)}` }], t);
  const ctx = await testModuleContext({ secrets: { TOKEN: 'abc' } });
  await assert.rejects(ctx.http.text(`${server.url}/forbidden`), (error: unknown) => {
    const text = isOrchError(error) ? error.details?.responseText : undefined;
    return typeof text === 'string' && text.startsWith('secondary rate limit for *** x') && text.length === 500;
  });
});
