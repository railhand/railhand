import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StoryRecord } from '@railhand/core-api';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { ensureWorkDir, workPaths } from '../../src/work/layout.ts';
import { runRetention } from '../../src/work/retention.ts';
import { buildRecord } from '../builders.ts';

const NOW = '2026-10-28T10:00:00.000Z';

function daysAgo(days: number): string {
  return new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
}

function ended(key: string, state: 'DONE' | 'CANCELLED', days: number): StoryRecord {
  return buildRecord(state, { key, history: [{ time: daysAgo(days + 5), to: 'IMPLEMENTING', reason: 'x' }, { time: daysAgo(days), to: state, reason: 'end' }] });
}

async function makeStory(workDir: string, key: string): Promise<void> {
  await mkdir(join(workPaths(workDir).storyDir(key), 'logs'), { recursive: true });
  await writeFile(workPaths(workDir).runLog(key), '{"kind":"x"}\n');
}

test('TC-828 a story folder that ended 91 days ago is deleted and one that ended 89 days ago is kept', async (t) => {
  const workDir = await tempDir(t);
  await ensureWorkDir(workDir);
  const records = new Map([
    ['TASK-0001', ended('TASK-0001', 'DONE', 91)],
    ['TASK-0002', ended('TASK-0002', 'CANCELLED', 89)],
    ['TASK-0003', buildRecord('IMPLEMENTING', { key: 'TASK-0003', history: [{ time: daysAgo(200), to: 'IMPLEMENTING', reason: 'x' }] })],
  ]);
  for (const key of ['TASK-0001', 'TASK-0002', 'TASK-0003', 'TASK-0004']) await makeStory(workDir, key);
  const result = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: (key) => Promise.resolve(records.get(key)) });
  assert.deepEqual(result.stories, ['TASK-0001']);
  assert.deepEqual(await readdir(workPaths(workDir).storiesDir), ['TASK-0002', 'TASK-0003', 'TASK-0004']);
});

test('TC-828 old request files in done and failed are deleted, new ones and open requests are kept', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const name = (days: number): string => `${daysAgo(days).replaceAll('-', '').replaceAll(':', '')}-abcd1234.json`;
  await writeFile(join(paths.requestsDoneDir, name(100)), '{}');
  await writeFile(join(paths.requestsDoneDir, name(10)), '{}');
  await writeFile(join(paths.requestsFailedDir, name(95)), '{}');
  await writeFile(join(paths.requestsDir, name(100)), '{}');
  const result = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: () => Promise.resolve(undefined) });
  assert.equal(result.requests, 2);
  assert.deepEqual(await readdir(paths.requestsDoneDir), [name(10)]);
  assert.deepEqual(await readdir(paths.requestsFailedDir), []);
  assert.deepEqual(await readdir(paths.requestsDir).then((names) => names.filter((n) => n.endsWith('.json'))), [name(100)]);
});

test('TC-828 process log lines older than the limit are removed, other lines stay', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const lines = [
    JSON.stringify({ time: daysAgo(120), kind: 'old' }),
    JSON.stringify({ time: daysAgo(3), kind: 'new' }),
    'not json',
    JSON.stringify({ kind: 'no-time' }),
  ];
  await writeFile(paths.processLog, lines.join('\n') + '\n');
  const result = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: () => Promise.resolve(undefined) });
  assert.equal(result.processLogLines, 1);
  assert.deepEqual((await readFile(paths.processLog, 'utf8')).trimEnd().split('\n'), lines.slice(1));
});

test('TC-828 retention works on an empty work folder and when a record cannot be read', async (t) => {
  const workDir = await tempDir(t);
  const empty = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: () => Promise.resolve(undefined) });
  assert.deepEqual(empty, { stories: [], requests: 0, processLogLines: 0 });
  await makeStory(workDir, 'TASK-0009');
  const broken = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: () => Promise.reject(new Error('unreadable')) });
  assert.deepEqual(broken.stories, []);
  assert.deepEqual(await readdir(workPaths(workDir).storiesDir), ['TASK-0009']);
});

test('TC-828 a request file with a name that has no time is judged by its modification time', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const old = join(paths.requestsDoneDir, 'old.json');
  const fresh = join(paths.requestsDoneDir, 'fresh.json');
  await writeFile(old, '{}');
  await writeFile(fresh, '{}');
  const past = new Date(Date.parse(NOW) - 100 * 86_400_000);
  await utimes(old, past, past);
  await utimes(fresh, new Date(Date.parse(NOW)), new Date(Date.parse(NOW)));
  const result = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: () => Promise.resolve(undefined) });
  assert.equal(result.requests, 1);
  assert.deepEqual(await readdir(paths.requestsDoneDir), ['fresh.json']);
});

test('TC-828 fix-found M6 the log file logs/railhand.log is in the layout and its old lines are removed too', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  assert.equal(paths.logFile, join(workDir, 'logs', 'railhand.log'));
  const lines = [JSON.stringify({ time: daysAgo(120), level: 'info', msg: 'old' }), JSON.stringify({ time: daysAgo(3), level: 'info', msg: 'new' })];
  await writeFile(paths.logFile, lines.join('\n') + '\n');
  const result = await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: () => Promise.resolve(undefined) });
  assert.equal(result.processLogLines, 1);
  assert.equal(await readFile(paths.logFile, 'utf8'), `${lines[1] ?? ''}\n`);
});

test('TC-859 retention deletes the unpacked folder of a deleted story and keeps the one of a newer story', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const records = new Map([['TASK-0001', ended('TASK-0001', 'DONE', 91)], ['TASK-0002', ended('TASK-0002', 'DONE', 89)]]);
  for (const key of records.keys()) {
    await makeStory(workDir, key);
    await mkdir(paths.unpackedStory(key), { recursive: true });
    await writeFile(join(paths.unpackedStory(key), 'result.json'), '{}');
  }
  await runRetention({ workDir, retentionDays: 90, clock: fixedClock(NOW), loadRecord: (key) => Promise.resolve(records.get(key)) });
  assert.deepEqual(await readdir(paths.storiesDir), ['TASK-0002']);
  assert.deepEqual(await readdir(paths.unpackedDir), ['TASK-0002']);
});
