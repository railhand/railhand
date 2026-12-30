import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { acquireLock } from '../../src/work/lock.ts';
import { ensureWorkDir } from '../../src/work/layout.ts';
import {
  classifyCommand,
  dispatchCommand,
  drainRequests,
  QUEUED_MESSAGE,
  requestFileName,
  watchRequests,
  writeRequest,
} from '../../src/work/requests.ts';
import type { CommandRequest } from '../../src/work/requests.ts';

const CLOCK = fixedClock('2026-10-28T10:00:00Z');

function request(command: string, args: string[], time = '2026-10-28T10:00:00.000Z'): CommandRequest {
  return { schemaVersion: 1, command, args, user: 'jdoe', time };
}

test('TC-805 with a live lock a resume command only writes a request file and runs nothing', async (t) => {
  const workDir = await tempDir(t);
  const lock = await acquireLock(workDir, process.pid, CLOCK);
  assert.ok('release' in lock);
  let ran = 0;
  const outcome = await dispatchCommand({
    workDir,
    command: 'resume',
    args: ['TASK-0001'],
    user: 'jdoe',
    clock: CLOCK,
    pid: process.pid + 1,
    act: () => Promise.resolve(++ran),
  });
  assert.equal(outcome.outcome, 'queued');
  assert.equal(ran, 0);
  assert.equal(QUEUED_MESSAGE, 'Request saved, serve handles it at the next tick');
  const names = await readdir(join(workDir, 'requests'));
  const files = names.filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 1);
  assert.match(files[0] ?? '', /^20261028T100000\.000Z-[0-9a-f]{8}\.json$/);
  assert.deepEqual(JSON.parse(await readFile(outcome.file, 'utf8')), request('resume', ['TASK-0001']));
  assert.equal((JSON.parse(await readFile(join(workDir, '.lock'), 'utf8')) as { pid: number }).pid, process.pid);
});

test('TC-805 without a lock a request command takes the lock, acts and releases it', async (t) => {
  const workDir = await tempDir(t);
  const seen: unknown[] = [];
  const outcome = await dispatchCommand({
    workDir,
    command: 'knowledge refresh',
    args: ['app'],
    user: 'jdoe',
    clock: CLOCK,
    pid: process.pid,
    act: async () => {
      seen.push(JSON.parse(await readFile(join(workDir, '.lock'), 'utf8')));
      return 'done';
    },
  });
  assert.deepEqual(outcome, { outcome: 'done', result: 'done' });
  assert.equal(seen.length, 1);
  await assert.rejects(readFile(join(workDir, '.lock'), 'utf8'), { code: 'ENOENT' });
  await assert.rejects(dispatchCommand({ workDir, command: 'cancel', args: ['X-1'], user: 'u', clock: CLOCK, pid: process.pid, act: () => Promise.reject(new Error('boom')) }), /boom/);
  await assert.rejects(readFile(join(workDir, '.lock'), 'utf8'), { code: 'ENOENT' });
});

test('TC-806 read only commands run while the lock is held and never touch it', async (t) => {
  const workDir = await tempDir(t);
  const lock = await acquireLock(workDir, process.pid, CLOCK);
  assert.ok('release' in lock);
  const before = await readFile(join(workDir, '.lock'), 'utf8');
  for (const command of ['lead status', 'knowledge show', 'config show', 'config schema', 'best-practices status', 'plugin list', 'doctor', 'health']) {
    assert.equal(classifyCommand(command), 'read-only', command);
    const outcome = await dispatchCommand({ workDir, command, args: [], user: 'jdoe', clock: CLOCK, pid: process.pid + 1, act: () => Promise.resolve('ran') });
    assert.deepEqual(outcome, { outcome: 'done', result: 'ran' });
  }
  assert.equal(await readFile(join(workDir, '.lock'), 'utf8'), before);
  assert.deepEqual(await readdir(workDir).then((n) => n.sort()), ['.lock']);
  for (const command of ['check', 'start', 'review', 'resume', 'cancel', 'knowledge refresh', 'knowledge clear']) {
    assert.equal(classifyCommand(command), 'queue', command);
  }
  for (const command of ['serve', 'run-once', 'best-practices update', 'plugin add']) assert.equal(classifyCommand(command), 'other', command);
});

test('TC-807 drainRequests handles files in name order, moves valid ones to done and invalid ones to failed', async (t) => {
  const workDir = await tempDir(t);
  await ensureWorkDir(workDir);
  const dir = join(workDir, 'requests');
  await writeFile(join(dir, '20261028T100002.000Z-bbbbbbbb.json'), JSON.stringify(request('cancel', ['TASK-0002'])));
  await writeFile(join(dir, '20261028T100001.000Z-aaaaaaaa.json'), '{ not json');
  await writeFile(join(dir, '20261028T100000.000Z-cccccccc.json'), JSON.stringify(request('resume', ['TASK-0001'])));
  await writeFile(join(dir, 'notes.txt'), 'ignored');
  const order: string[] = [];
  const results = await drainRequests(workDir, (entry) => {
    order.push(entry.command + ' ' + entry.args.join(' '));
    return Promise.resolve({ handled: entry.args[0] });
  }, CLOCK);
  assert.deepEqual(order, ['resume TASK-0001', 'cancel TASK-0002']);
  assert.deepEqual(results.map((r) => [r.name, r.status]), [
    ['20261028T100000.000Z-cccccccc.json', 'done'],
    ['20261028T100001.000Z-aaaaaaaa.json', 'failed'],
    ['20261028T100002.000Z-bbbbbbbb.json', 'done'],
  ]);
  assert.deepEqual((await readdir(dir)).sort(), ['done', 'failed', 'notes.txt']);
  assert.deepEqual((await readdir(join(dir, 'done'))).sort(), ['20261028T100000.000Z-cccccccc.json', '20261028T100002.000Z-bbbbbbbb.json']);
  const done = JSON.parse(await readFile(join(dir, 'done', '20261028T100000.000Z-cccccccc.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(done.result, { handled: 'TASK-0001' });
  assert.equal(done.handledAt, '2026-10-28T10:00:00.000Z');
  assert.deepEqual(done.request, request('resume', ['TASK-0001']));
  const failed = JSON.parse(await readFile(join(dir, 'failed', '20261028T100001.000Z-aaaaaaaa.json'), 'utf8')) as Record<string, unknown>;
  assert.match(String(failed.reason), /JSON/);
  assert.equal(failed.raw, '{ not json');
});

test('TC-807 a handler that throws sends the file to failed with the reason, and a handled file is not run twice', async (t) => {
  const workDir = await tempDir(t);
  await ensureWorkDir(workDir);
  await writeRequest(workDir, request('start', ['a.md']));
  await writeRequest(workDir, { ...request('bogus', []), schemaVersion: 2 as 1 });
  const first = await drainRequests(workDir, () => Promise.reject(new Error('Bearer abc123 failed')), CLOCK);
  assert.deepEqual(first.map((r) => r.status), ['failed', 'failed']);
  const names = await readdir(join(workDir, 'requests', 'failed'));
  const reasons = await Promise.all(names.map(async (n) => (JSON.parse(await readFile(join(workDir, 'requests', 'failed', n), 'utf8')) as { reason: string }).reason));
  assert.ok(reasons.includes('Bearer *** failed'), reasons.join('|'));
  assert.equal(reasons.length, 2);
  assert.deepEqual(await drainRequests(workDir, () => Promise.resolve(1), CLOCK), []);
  assert.match(requestFileName('2026-10-28T10:00:00.123Z'), /^20261028T100000\.123Z-[0-9a-f]{8}\.json$/);
});

test('TC-807 watchRequests wakes the caller when a request file appears', async (t) => {
  const workDir = await tempDir(t);
  let wake: () => void = () => undefined;
  const woken = new Promise<void>((resolve) => (wake = resolve));
  const stop = await watchRequests(workDir, wake);
  // Also a test that fails or times out closes the watcher, else the test process would not end.
  t.after(stop);
  await writeRequest(workDir, request('check', []));
  await woken;
});

test('watchRequests wakes the caller for a new request file that gave no file event', async (t) => {
  const workDir = await tempDir(t);
  let wakes = 0;
  const woken = Promise.withResolvers<undefined>();
  // The events of the system can be lost, so this watch reports nothing at all.
  const silent = (): { close: () => void; on: () => undefined } => ({ close: () => undefined, on: () => undefined });
  const stop = await watchRequests(
    workDir,
    () => {
      wakes += 1;
      woken.resolve(undefined);
    },
    { watch: silent, recheckMs: 10 },
  );
  t.after(stop);
  await writeRequest(workDir, request('check', []));
  assert.notEqual(await Promise.race([woken.promise.then(() => 'woken'), delay(2000, 'never', { ref: false })]), 'never');
  // The same file does not wake the caller again, also when it stays because it waits for a later tick.
  await delay(100);
  assert.equal(wakes, 1);
});
