import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { Masker } from '../../src/log/mask.ts';
import { createStoryCleanup } from '../../src/work/cleanup.ts';
import type { StoryCleanupDeps } from '../../src/work/cleanup.ts';
import { ensureWorkDir } from '../../src/work/layout.ts';
import type { WorkPaths } from '../../src/work/layout.ts';
import { buildRecord } from '../builders.ts';
import { listFiles, makeStoryFolder } from './story-folder.ts';

const NOW = '2026-10-28T10:00:00.000Z';
const DAY = 86_400_000;
const CLEANED = ['logs/run-log.jsonl', 'story-archive.tar.br', 'story.md'];

function ended(key: string, state: StoryRecord['state'], days = 0): StoryRecord {
  return buildRecord(state, { key, history: [{ time: new Date(Date.parse(NOW) - days * DAY).toISOString(), to: state, reason: 'x' }] });
}

async function setup(t: TestContext, keys: string[], patch: Partial<StoryCleanupDeps> = {}) {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  for (const key of keys) await makeStoryFolder(paths.storyDir(key));
  const clock = fixedClock(NOW);
  const records = new Map<string, StoryRecord>(keys.map((key) => [key, ended(key, 'DONE')]));
  const loaded: string[] = [];
  const warnings: string[] = [];
  const deps: StoryCleanupDeps = {
    workDir, enabled: true, afterDays: 0, clock, masker: new Masker(),
    loadRecord: (key) => {
      loaded.push(key);
      return Promise.resolve(records.get(key));
    },
    runningStories: () => [],
    logger: { warn: (msg) => warnings.push(msg) },
    ...patch,
  };
  return { paths, clock, records, loaded, warnings, cleanup: createStoryCleanup(deps) };
}

async function filesOf(paths: WorkPaths, keys: string[]): Promise<string[][]> {
  return Promise.all(keys.map((key) => listFiles(paths.storyDir(key))));
}

test('TC-851 stories that are not finished, not old enough, running or without a record do not change', async (t) => {
  const keys = ['TASK-0001', 'TASK-0002', 'TASK-0003', 'TASK-0004', 'TASK-0005', 'TASK-0006'];
  const h = await setup(t, keys, { afterDays: 7, runningStories: () => ['TASK-0004'] });
  h.records.set('TASK-0001', ended('TASK-0001', 'IMPLEMENTING', 30));
  h.records.set('TASK-0002', ended('TASK-0002', 'BLOCKED', 30));
  h.records.set('TASK-0003', ended('TASK-0003', 'DONE', 1));
  h.records.set('TASK-0004', ended('TASK-0004', 'DONE', 30));
  h.records.delete('TASK-0005');
  h.records.set('TASK-0006', ended('TASK-0006', 'DONE', 30));
  const before = await filesOf(h.paths, keys);
  assert.deepEqual(await h.cleanup.run({ user: 'jdoe', skip: ['TASK-0006'] }), []);
  assert.deepEqual(await filesOf(h.paths, keys), before);
});

test('TC-851 with enabled false the automatic cleanup changes nothing', async (t) => {
  const h = await setup(t, ['TASK-0001'], { enabled: false });
  const before = await filesOf(h.paths, ['TASK-0001']);
  assert.deepEqual(await h.cleanup.run({ user: 'jdoe' }), []);
  assert.deepEqual(await filesOf(h.paths, ['TASK-0001']), before);
  assert.deepEqual(h.loaded, []);
});

test('TC-851 a story is cleaned when the days are over, and a cancelled story too', async (t) => {
  const h = await setup(t, ['TASK-0001', 'TASK-0002'], { afterDays: 7 });
  h.records.set('TASK-0001', ended('TASK-0001', 'DONE', 6));
  h.records.set('TASK-0002', ended('TASK-0002', 'CANCELLED', 7));
  assert.deepEqual((await h.cleanup.run({ user: 'jdoe' })).map((entry) => entry.key), ['TASK-0002']);
  h.clock.advance(DAY);
  assert.deepEqual((await h.cleanup.run({ user: 'jdoe' })).map((entry) => entry.key), ['TASK-0001']);
  assert.deepEqual(await listFiles(h.paths.storyDir('TASK-0001')), CLEANED);
});

test('TC-855 one run cleans at most 5 stories, and a failed story is tried again only after 24 hours', async (t) => {
  const keys = Array.from({ length: 7 }, (_, index) => `TASK-000${String(index + 1)}`);
  let fail = true;
  const read = (path: string): Promise<Buffer> => (fail && path.endsWith(join('TASK-0001', 'decisions.md')) ? Promise.reject(new Error('EACCES')) : readFile(path));
  const h = await setup(t, keys, { archive: { read } });
  const run = async (): Promise<string[]> => (await h.cleanup.run({ user: 'jdoe' })).map((entry) => entry.key);
  assert.deepEqual(await run(), ['TASK-0002', 'TASK-0003', 'TASK-0004', 'TASK-0005']);
  assert.equal(h.warnings.length, 1);
  assert.deepEqual(await run(), ['TASK-0006', 'TASK-0007']);
  h.clock.advance(DAY - 1);
  assert.deepEqual(await run(), []);
  assert.equal(h.warnings.length, 1);
  fail = false;
  h.clock.advance(1);
  assert.deepEqual(await run(), ['TASK-0001']);
});

test('TC-855 a cleaned story is not loaded again, and only one story is cleaned with `only`', async (t) => {
  const h = await setup(t, ['TASK-0001', 'TASK-0002']);
  assert.deepEqual((await h.cleanup.run({ user: 'jdoe', only: 'TASK-0002' })).map((entry) => entry.key), ['TASK-0002']);
  await h.cleanup.run({ user: 'jdoe' });
  h.loaded.length = 0;
  assert.deepEqual(await h.cleanup.run({ user: 'jdoe' }), []);
  assert.deepEqual(h.loaded, []);
});

test('TC-855 a stop signal ends the automatic cleanup', async (t) => {
  const h = await setup(t, ['TASK-0001'], { signal: AbortSignal.abort() });
  const before = await filesOf(h.paths, ['TASK-0001']);
  assert.deepEqual(await h.cleanup.run({ user: 'jdoe' }), []);
  assert.deepEqual(await filesOf(h.paths, ['TASK-0001']), before);
  assert.deepEqual(h.warnings, []);
});

test('TC-856 a knowledge folder has no record and ends at the newest modification time of its files', async (t) => {
  const h = await setup(t, [], { afterDays: 1 });
  const dir = h.paths.storyDir('knowledge-demo');
  await makeStoryFolder(dir);
  const time = new Date(Date.parse(NOW));
  for (const name of await listFiles(dir)) await utimes(`${dir}/${name}`, time, time);
  assert.deepEqual(await h.cleanup.run({ user: 'jdoe' }), []);
  h.clock.advance(DAY);
  assert.deepEqual((await h.cleanup.run({ user: 'jdoe' })).map((entry) => entry.key), ['knowledge-demo']);
  assert.deepEqual(await listFiles(dir), CLEANED);
  assert.deepEqual(h.loaded, []);
});

test('TC-857 the manual cleanup ignores enabled and afterDays, and refuses a story that is not finished', async (t) => {
  const h = await setup(t, ['TASK-0001', 'TASK-0002', 'TASK-0003'], { enabled: false, afterDays: 30 });
  h.records.set('TASK-0002', ended('TASK-0002', 'IMPLEMENTING'));
  const usage = (pattern: RegExp) => (error: unknown): boolean => error instanceof Error && pattern.test(error.message) && (error as { details?: { exitCode?: number } }).details?.exitCode === 2;
  await assert.rejects(h.cleanup.one('TASK-0002', 'jdoe'), usage(/not DONE or CANCELLED/));
  await assert.rejects(h.cleanup.one('TASK-9999', 'jdoe'), usage(/no story folder/));
  await assert.rejects(h.cleanup.one('../x', 'jdoe'), usage(/not allowed/));
  const all = await h.cleanup.all('jdoe');
  assert.deepEqual(all.cleaned.map((entry) => entry.key), ['TASK-0001', 'TASK-0003']);
  assert.deepEqual(all.failed, []);
  assert.equal(await h.cleanup.one('TASK-0001', 'jdoe'), undefined);
});

test('TC-857 the manual cleanup of all stories has no limit and names each failed story', async (t) => {
  const keys = Array.from({ length: 7 }, (_, index) => `TASK-000${String(index + 1)}`);
  const read = (path: string): Promise<Buffer> => (path.endsWith(join('TASK-0001', 'decisions.md')) ? Promise.reject(new Error('EACCES')) : readFile(path));
  const h = await setup(t, keys, { archive: { read } });
  const all = await h.cleanup.all('jdoe');
  assert.equal(all.cleaned.length, 6);
  assert.deepEqual(all.failed.map((entry) => entry.key), ['TASK-0001']);
});
