import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { acquireLock, EXIT_LOCK_HELD, inspectLock, lockHeldMessage } from '../../src/work/lock.ts';

const CLOCK = fixedClock('2026-10-28T10:00:00Z');

test('TC-803 the first start creates .lock with pid, start time and heartbeat, the second start gets heldBy', async (t) => {
  const workDir = await tempDir(t);
  const first = await acquireLock(workDir, process.pid, CLOCK);
  assert.ok('release' in first);
  const saved = JSON.parse(await readFile(join(workDir, '.lock'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(saved, {
    schemaVersion: 1,
    pid: process.pid,
    startedAt: '2026-10-28T10:00:00.000Z',
    heartbeatAt: '2026-10-28T10:00:00.000Z',
  });
  const second = await acquireLock(workDir, process.pid + 1, CLOCK);
  assert.deepEqual(second, { heldBy: process.pid });
  assert.equal(EXIT_LOCK_HELD, 1);
  assert.match(lockHeldMessage(process.pid), new RegExp(`\\b${String(process.pid)}\\b`));
  await first.release();
});

test('TC-803 a lock of a process that no longer runs is replaced and reported as stale', async (t) => {
  const workDir = await tempDir(t);
  const old = { schemaVersion: 1, pid: 4_000_001, startedAt: '2026-10-28T08:00:00.000Z', heartbeatAt: '2026-10-28T09:30:00.000Z' };
  await writeFile(join(workDir, '.lock'), JSON.stringify(old));
  const lock = await acquireLock(workDir, process.pid, CLOCK, (pid) => pid !== old.pid);
  assert.ok('release' in lock);
  assert.deepEqual(lock.staleFrom, old);
  assert.equal(lock.info.pid, process.pid);
  assert.equal((await inspectLock(workDir)).state, 'held');
});

test('TC-803 a broken lock file counts as stale, and a lock of a live process stays', async (t) => {
  const workDir = await tempDir(t);
  await writeFile(join(workDir, '.lock'), 'half a file');
  const lock = await acquireLock(workDir, process.pid, CLOCK);
  assert.ok('release' in lock);
  assert.equal(lock.staleFrom, undefined);
  await lock.release();
  await writeFile(join(workDir, '.lock'), JSON.stringify({ schemaVersion: 1, pid: 77, startedAt: 'x', heartbeatAt: 'x' }));
  assert.deepEqual(await acquireLock(workDir, 5, CLOCK, () => true), { heldBy: 77 });
});

test('TC-803 heartbeat updates the lock and the heartbeat file, and release removes only an own lock', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const lock = await acquireLock(workDir, process.pid, clock);
  assert.ok('release' in lock);
  clock.advance(60_000);
  await lock.heartbeat();
  const inspected = await inspectLock(workDir);
  assert.equal(inspected.state, 'held');
  assert.equal(inspected.info?.heartbeatAt, '2026-10-28T10:01:00.000Z');
  assert.equal(inspected.info.startedAt, '2026-10-28T10:00:00.000Z');
  assert.equal((await readFile(join(workDir, 'heartbeat'), 'utf8')).trim(), '2026-10-28T10:01:00.000Z');
  await lock.release();
  await lock.release();
  assert.equal((await inspectLock(workDir)).state, 'free');
  const other = { schemaVersion: 1, pid: process.pid + 5, startedAt: 'a', heartbeatAt: 'a' };
  await writeFile(join(workDir, '.lock'), JSON.stringify(other));
  await lock.release();
  assert.ok(await stat(join(workDir, '.lock')).then(() => true, () => false));
  assert.equal((await inspectLock(workDir, () => false)).state, 'stale');
});

test('TC-803 many parallel starts: exactly one gets the lock', async (t) => {
  // The race window is very small, so the same check runs many times with many starts.
  for (let round = 0; round < 200; round += 1) {
    const workDir = await tempDir(t);
    const starts = Array.from({ length: 6 }, () => acquireLock(workDir, process.pid, CLOCK));
    const results = await Promise.all(starts);
    assert.equal(results.filter((entry) => 'release' in entry).length, 1, `round ${String(round)}`);
    assert.equal(results.filter((entry) => 'heldBy' in entry).length, 5, `round ${String(round)}`);
  }
});

test('TC-804 a lock with the own PID that an earlier process left is taken over and reported as stale', async (t) => {
  // After a crash in a container the new process often has the PID of the old one, for example 1.
  const workDir = await tempDir(t);
  const old = { schemaVersion: 1, pid: process.pid, startedAt: '2026-10-28T08:00:00.000Z', heartbeatAt: '2026-10-28T09:30:00.000Z' };
  await writeFile(join(workDir, '.lock'), JSON.stringify(old));
  assert.equal((await inspectLock(workDir)).state, 'stale');
  const lock = await acquireLock(workDir, process.pid, CLOCK);
  assert.ok('release' in lock);
  assert.deepEqual(lock.staleFrom, old);
  assert.equal((await inspectLock(workDir)).state, 'held');
  assert.deepEqual(await acquireLock(workDir, process.pid, CLOCK), { heldBy: process.pid });
  await lock.release();
  assert.ok('release' in (await acquireLock(workDir, process.pid, CLOCK)));
});

test('two starts that find the same stale lock never both get the lock', async (t) => {
  const workDir = await tempDir(t);
  await writeFile(join(workDir, '.lock'), JSON.stringify({ schemaVersion: 1, pid: 4_000_001, startedAt: 'x', heartbeatAt: 'x' }));
  const alive = (pid: number): boolean => pid !== 4_000_001;
  let second: Awaited<ReturnType<typeof acquireLock>> | undefined;
  // The second start runs while the first one is between its last read of the stale lock and the removal of it.
  const beforeRemove = async (): Promise<void> => {
    second = await acquireLock(workDir, 6, CLOCK, alive);
  };
  const first = await acquireLock(workDir, 5, CLOCK, alive, { beforeRemove });
  assert.ok(second !== undefined);
  assert.equal([first, second].filter((entry) => 'release' in entry).length, 1);
  assert.deepEqual(second, { heldBy: 5 });
  assert.deepEqual((await readdir(workDir)).sort(), ['.lock']);
});

test('a takeover file that a killed start left does not stop later starts', async (t) => {
  const workDir = await tempDir(t);
  const dead = JSON.stringify({ schemaVersion: 1, pid: 4_000_001, startedAt: 'x', heartbeatAt: 'x' });
  await writeFile(join(workDir, '.lock'), dead);
  await writeFile(join(workDir, '.lock.takeover'), dead);
  const lock = await acquireLock(workDir, 5, CLOCK, (pid) => pid !== 4_000_001);
  assert.ok('release' in lock);
  assert.deepEqual((await readdir(workDir)).sort(), ['.lock']);
});
