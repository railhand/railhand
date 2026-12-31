import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { formatLeadStatus } from '../../src/commands/lead-status.ts';
import type { LeadStatusData } from '../../src/commands/lead-status.ts';
import { STATUS_FILE, mergeLiveStatus, writeStatusSnapshot } from '../../src/engine/status-snapshot.ts';
import { runServe } from '../../src/serve/loop.ts';
import type { SignalSource } from '../../src/serve/loop.ts';
import { acquireLock } from '../../src/work/lock.ts';
import { workPaths } from '../../src/work/layout.ts';
import { buildPartRecord, buildRecord } from '../builders.ts';
import { makeEngine } from '../engine/helpers.ts';
import { NOW, cfgOf, unitOf } from '../lead/helpers.ts';

const EMPTY: LeadStatusData = { running: [], queue: [], breakers: [], blocked: [], failures: [] };

const source = () => ({
  waiting: [unitOf({ id: 'TASK-0002:write-spec:1', storyKey: 'TASK-0002', actions: [{ kind: 'log', storyKey: 'TASK-0002', event: 'x', details: { secret: 'story text' } }] })],
  engine: {
    running: { list: () => [{ id: 'TASK-0001:analyze-requirements:1', storyKey: 'TASK-0001', agent: true, needs: ['claude-code'], startedAt: NOW.toISOString() }] },
    breakers: { states: () => [{ system: 'tracker', failures: 5, status: 'open' as const, since: NOW.toISOString() }] },
  },
});

test('a lead status without a running process says what only a running serve knows', async (t) => {
  const workDir = await tempDir(t);
  const merged = await mergeLiveStatus(EMPTY, { workDir, clock: fixedClock(NOW.toISOString()), pollSeconds: 60 });
  const text = formatLeadStatus(merged, NOW, cfgOf()).join('\n');
  assert.match(text, /No running railhand process holds the lock/);
  assert.match(text, /live only in the memory of a running "serve" process/);
  assert.deepEqual(merged.running, []);
});

test('TC-728 without a serve process, or without its snapshot, the note does not say that the breaker states are empty', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock(NOW.toISOString());
  const none = await mergeLiveStatus(EMPTY, { workDir, clock, pollSeconds: 60 });
  const lock = await acquireLock(workDir, process.pid, clock);
  assert.ok('heartbeat' in lock);
  const noSnapshot = await mergeLiveStatus(EMPTY, { workDir, clock, pollSeconds: 60 });
  await lock.release();
  for (const note of [(none.notes ?? []).join(' '), (noSnapshot.notes ?? []).join(' ')]) {
    assert.match(note, /breaker states come from breakers\.json/);
    assert.doesNotMatch(note, /breaker states are shown as empty/);
  }
});

test('with a live process the status shows its running units, the queue and the breakers from the snapshot, without the story text', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock(NOW.toISOString());
  const lock = await acquireLock(workDir, process.pid, clock);
  assert.ok('heartbeat' in lock);
  await writeStatusSnapshot(workDir, source(), process.pid, clock);
  assert.doesNotMatch(await readFile(workPaths(workDir).workDir + `/${STATUS_FILE}`, 'utf8'), /story text/);
  clock.advance(30_000);
  const merged = await mergeLiveStatus(EMPTY, { workDir, clock, pollSeconds: 60 });
  assert.deepEqual(merged.running.map((unit) => unit.id), ['TASK-0001:analyze-requirements:1']);
  assert.deepEqual(merged.queue.map((unit) => unit.id), ['TASK-0002:write-spec:1']);
  assert.deepEqual(merged.breakers.map((state) => [state.system, state.status]), [['tracker', 'open']]);
  assert.match((merged.notes ?? []).join(' '), new RegExp(`PID ${String(process.pid)}`));
  clock.advance(10 * 60_000);
  const old = await mergeLiveStatus(EMPTY, { workDir, clock, pollSeconds: 60 });
  assert.deepEqual(old.running, [], 'an old snapshot is not trusted');
  assert.match((old.notes ?? []).join(' '), /no recent status snapshot/);
  await lock.release();
});

test('a snapshot of a process that no longer runs is not used', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock(NOW.toISOString());
  await writeStatusSnapshot(workDir, source(), process.pid, clock);
  const merged = await mergeLiveStatus(EMPTY, { workDir, clock, pollSeconds: 60 });
  assert.deepEqual(merged.running, []);
  assert.match((merged.notes ?? []).join(' '), /No running railhand process/);
});

test('the serve loop writes the status snapshot after each tick', async (t) => {
  const h = await makeEngine(t);
  const lock = await acquireLock(h.workDir, process.pid, h.clock);
  assert.ok('heartbeat' in lock);
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const done = runServe({ orch: h.orch, lock, clock: h.clock, workDir: h.workDir, pollSeconds: 60, signals, logger: h.orch.engine.logger });
  const file = `${h.workDir}/${STATUS_FILE}`;
  for (let turn = 0; turn < 600 && !(await stat(file).then(() => true, () => false)); turn += 1) await delay(5);
  const written = JSON.parse(await readFile(file, 'utf8')) as { pid: number; schemaVersion: number };
  assert.deepEqual([written.pid, written.schemaVersion], [process.pid, 1]);
  signals.emit('SIGTERM');
  await done;
});

test('blocked parts show their own reason, not the reason of the story, and a wait shows its time and reason', async (t) => {
  const h = await makeEngine(t);
  const record = buildRecord('IMPLEMENTING', {
    parts: [buildPartRecord({ number: 1, state: 'BLOCKED', subTaskKey: 'TASK-0001-01' }), buildPartRecord({ number: 2, state: 'BLOCKED', subTaskKey: 'TASK-0001-02' })],
    due: [{ unit: 'TASK-0001:post-message:1', time: new Date(h.clock.now().getTime() + 60_000).toISOString() }],
    decisions: [{ time: h.clock.now().toISOString(), unit: 'TASK-0001:post-message:1', rule: 'LEAD-TRANSIENT', action: 'wait', reason: 'Transient error, wait 10 s and retry', applied: true }],
  });
  await h.addStory(record);
  const log = h.paths.runLog('TASK-0001');
  const lines = [
    { time: '2026-10-28T09:00:00.000Z', kind: 'part-state', part: 1, to: 'BLOCKED', reason: 'The rebase has conflicts after 3 rounds' },
    { time: '2026-10-28T09:10:00.000Z', kind: 'blocked', part: 2, rule: 'LEAD-LIMIT', reason: 'The fix loop used 3 rounds' },
    { time: '2026-10-28T09:20:00.000Z', kind: 'state', to: 'IMPLEMENTING', reason: 'something else' },
  ];
  await mkdir(dirname(log), { recursive: true });
  await writeFile(log, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  const status = await h.orch.leadStatus();
  assert.deepEqual(status.blocked.map((entry) => [entry.partNumber, entry.reason]), [[1, 'The rebase has conflicts after 3 rounds'], [2, 'The fix loop used 3 rounds']]);
  assert.deepEqual(status.waits?.map((wait) => [wait.unit, wait.reason]), [['TASK-0001:post-message:1', 'Transient error, wait 10 s and retry']]);
  const text = formatLeadStatus(status, h.clock.now(), cfgOf()).join('\n');
  assert.match(text, /Waiting:\n {2}TASK-0001:post-message:1 {2}until .* Transient error/);
});

test('TC-728 a secret that the 300 character cut of a block reason divides is masked first', async (t) => {
  const h = await makeEngine(t);
  const token = 'tok-3f9a1c7e5b2d8a4f';
  h.orch.engine.masker.register(token);
  const reason = `${'x '.repeat(145)}${token}`;
  await h.addStory(buildRecord('BLOCKED', { history: [{ time: '2026-10-28T09:00:00.000Z', to: 'BLOCKED', reason }] }));
  const status = await h.orch.leadStatus();
  assert.deepEqual(status.blocked.map((entry) => entry.reason), [`${'x '.repeat(145)}***`]);
});
