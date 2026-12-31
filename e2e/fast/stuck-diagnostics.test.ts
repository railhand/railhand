import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import type { DriveResult } from '../harness/flow.ts';
import { assertNotStuck, describeLock, describeStuck, shorten, snapshotDifferences } from '../harness/stuck.ts';

function fakeRecord(overrides: Partial<StoryRecord> = {}): StoryRecord {
  return {
    schemaVersion: 1,
    key: 'TASK-0001',
    kind: 'feature',
    state: 'BLOCKED',
    owner: 'owner',
    priority: 3,
    revision: 4,
    costUsd: 0,
    expected: { status: 'Blocked' },
    knowledgeVersions: {},
    handled: { commentIds: [], fileHashes: {} },
    parts: [
      {
        number: 1,
        slug: 'add-method',
        title: 'Add method',
        state: 'BLOCKED',
        specHash: 'abc123',
        planVersion: 1,
        dependsOn: [],
        counters: { gateRounds: 1, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 },
        findingFingerprints: [],
        handledThreadIds: [],
      },
    ],
    counters: { refinementRounds: 0, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} },
    decisions: [],
    due: [],
    history: [{ time: '2026-12-15T10:00:00.000Z', from: 'IMPLEMENTING', to: 'BLOCKED', reason: 'Gate 3 failed after build error' }],
    ...overrides,
  };
}

function fakeDrive(overrides: Partial<DriveResult> = {}): DriveResult {
  return {
    key: 'TASK-0001',
    record: fakeRecord(),
    runs: [
      {
        index: 1,
        args: ['run-once'],
        writes: 0,
        result: { code: 0, signal: null, stdout: 'tick done', stderr: 'maven wrapper failed', timedOut: false },
      },
    ],
    stuck: true,
    killed: false,
    ...overrides,
  };
}

test('describeStuck prints the story state, part states, block reasons, failure records and last CLI output', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-stuck-test-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const logDir = join(workDir, 'stories', 'TASK-0001', 'logs');
  await mkdir(logDir, { recursive: true });
  await writeFile(
    join(logDir, 'run-log.jsonl'),
    [
      JSON.stringify({ time: '2026-12-15T10:00:00.000Z', kind: 'part-state', part: 1, to: 'BLOCKED', reason: 'build command exited 1' }),
      JSON.stringify({ time: '2026-12-15T10:00:01.000Z', kind: 'blocked', part: 1, reason: 'mvn failed with exit code 1' }),
      JSON.stringify({ time: '2026-12-15T10:00:02.000Z', kind: 'failure-record', step: 'gates', what: 'gate-3', kindOf: 'permanent', status: 'blocked', message: 'No JDK found' }),
    ].join('\n') + '\n',
  );

  const text = await describeStuck({ workDir }, fakeDrive());
  assert.match(text, /key=TASK-0001/);
  assert.match(text, /state=BLOCKED/);
  assert.match(text, /part 01: BLOCKED/);
  assert.match(text, /Gate 3 failed after build error/);
  assert.match(text, /mvn failed with exit code 1/);
  assert.match(text, /No JDK found/);
  assert.match(text, /maven wrapper failed/);
});

test('describeStuck includes process log events when no story was accepted', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-stuck-proc-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const logDir = join(workDir, 'logs');
  await mkdir(logDir, { recursive: true });
  await writeFile(
    join(logDir, 'process.jsonl'),
    JSON.stringify({ time: '2026-12-15T10:00:00.000Z', kind: 'failure-record', message: 'tracker poll failed' }) + '\n',
  );

  const text = await describeStuck({ workDir }, fakeDrive({ key: undefined, record: undefined }));
  assert.match(text, /key=none/);
  assert.match(text, /state=none/);
  assert.match(text, /tracker poll failed/);
});

test('assertNotStuck passes when stuck is false and includes diagnostics when stuck is true', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-stuck-assert-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  await assertNotStuck({ workDir }, fakeDrive({ stuck: false }), 'the story must reach the human review');
  await assert.rejects(
    () => assertNotStuck({ workDir }, fakeDrive({ stuck: true }), 'the story must reach the human review'),
    /the story must reach the human review[\s\S]*state=BLOCKED/,
  );
});

test('TC-2203 the diagnostics list each call with its exit code, writes and kill point', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-stuck-calls-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const result = { code: 137, signal: null, stdout: '', stderr: '', timedOut: false };
  const runs = [
    { index: 1, args: ['run-once'], writes: 3, result, killAfter: 2 },
    { index: 2, args: ['run-once'], writes: 1, result: { ...result, code: 1 } },
  ];
  const text = await describeStuck({ workDir }, fakeDrive({ runs }));
  assert.match(text, /#1 run-once: exit 137, 3 writes, kill after write 2\n\s+#2 run-once: exit 1, 1 writes/);
});

test('TC-2203 the diagnostics say who has the work folder lock', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-stuck-lock-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  assert.equal(await describeLock(workDir), 'work folder lock: none');
  const lock = (pid: number): string => JSON.stringify({ schemaVersion: 1, pid, startedAt: '2026-12-15T10:00:00.000Z', heartbeatAt: '2026-12-15T10:00:00.000Z' });
  await writeFile(join(workDir, '.lock'), lock(process.pid));
  assert.match(await describeLock(workDir), new RegExp(`"pid":${String(process.pid)}[\\s\\S]*process ${String(process.pid)} is running[\\s\\S]*node`, 'i'));
  // No process can have this ID.
  await writeFile(join(workDir, '.lock'), lock(2_000_000_000));
  assert.match(await describeLock(workDir), /process 2000000000 is not running/);
});

test('TC-2203 the diagnostics say when the process of the work folder lock cannot be checked', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-stuck-nops-'));
  const path = process.env.PATH ?? '';
  t.after(() => {
    process.env.PATH = path;
    return rm(workDir, { recursive: true, force: true });
  });
  await writeFile(join(workDir, '.lock'), JSON.stringify({ pid: 4711 }));
  // With this PATH neither `ps` nor `tasklist` can start, like in a container without them.
  process.env.PATH = workDir;
  assert.match(await describeLock(workDir), /process 4711 cannot be checked: .*ENOENT/);
});

test('TC-2203 a long failure message keeps its start and its end', () => {
  const text = `START${'x'.repeat(10_000)}the reason of the failure`;
  const short = shorten(text, 1000);
  assert.ok(short.length < 1100, String(short.length));
  assert.match(short, /^START[\s\S]*characters left out[\s\S]*the reason of the failure$/);
  assert.equal(shorten('short', 1000), 'short');
});

test('TC-2203 a result that differs from the baseline names each key with both values', () => {
  const base = { state: 'DONE', parts: ['DONE'], files: ['a'] };
  assert.equal(snapshotDifferences(base, { ...base }), '');
  assert.equal(snapshotDifferences(base, { ...base, state: 'BLOCKED', parts: ['BLOCKED'] }), 'state: expected "DONE", got "BLOCKED"\nparts: expected ["DONE"], got ["BLOCKED"]');
});
