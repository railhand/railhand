import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { TestContext } from 'node:test';
import { brotliCompressSync } from 'node:zlib';
import { directoryLinkType, fixedClock, tempDir } from '@railhand/core-testkit';
import { Masker } from '../../src/log/mask.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { ensureWorkDir } from '../../src/work/layout.ts';
import { createStoryCleanup } from '../../src/work/cleanup.ts';
import { cleanStoryFolder } from '../../src/work/story-archive.ts';
import { unpackStory } from '../../src/work/story-unpack.ts';
import { TAR_END, tarHeader, tarPadding } from '../../src/work/tar.ts';
import { buildRecord } from '../builders.ts';
import { ARCHIVED, archiveFiles, KEPT, listFiles, makeStoryFolder, writeFiles } from './story-folder.ts';

const NOW = '2026-10-28T10:00:00.000Z';
const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

async function story(t: TestContext): Promise<string> {
  const dir = join(await tempDir(t), 'TASK-0001');
  await makeStoryFolder(dir);
  return dir;
}

/** The files of the story without the logs, which the cleanup deletes first. */
const AFTER_FAILURE = [...Object.keys(KEPT), ...Object.keys(ARCHIVED)].sort();

test('TC-850 the cleanup deletes the logs and pi-agent, keeps story.md and the run log, and archives all other files', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const dir = paths.storyDir('TASK-0001');
  await makeStoryFolder(dir);
  const cleanup = createStoryCleanup({ workDir, enabled: true, afterDays: 0, clock: fixedClock(NOW), masker: new Masker(), loadRecord: () => Promise.resolve(buildRecord('DONE')), runningStories: () => [], logger: { warn: () => undefined } });
  const result = await cleanup.one('TASK-0001', 'jdoe');
  assert.deepEqual(await listFiles(dir), ['logs/run-log.jsonl', 'story-archive.tar.br', 'story.md']);
  assert.deepEqual(await readdir(dir).then((names) => names.sort()), ['logs', 'story-archive.tar.br', 'story.md']);
  assert.deepEqual(await archiveFiles(join(dir, 'story-archive.tar.br')), ARCHIVED);
  assert.equal(await readFile(join(dir, 'story.md'), 'utf8'), KEPT['story.md']);
  const log = await readFile(join(dir, 'logs', 'run-log.jsonl'), 'utf8');
  assert.ok(log.startsWith(KEPT['logs/run-log.jsonl'] ?? '?'));
  const events = await readRunLog(paths.runLog('TASK-0001'));
  assert.equal(events.length, 2);
  assert.deepEqual({ ...events[1], bytesBefore: 0, bytesAfter: 0 }, { time: NOW, kind: 'cleanup', user: 'jdoe', storyKey: 'TASK-0001', deletedLogs: 2, archivedFiles: Object.keys(ARCHIVED).length, bytesBefore: 0, bytesAfter: 0 });
  assert.ok(result !== undefined && result.bytesBefore > result.bytesAfter);
  assert.equal(events[1]?.bytesBefore, result.bytesBefore);
});

test('TC-852 a file that cannot be read keeps the files of the archive and leaves no temp file', async (t) => {
  const dir = await story(t);
  const read = (path: string): Promise<Buffer> => (path.endsWith('prompt.md') ? Promise.reject(new Error('EACCES: permission denied')) : readFile(path));
  await assert.rejects(cleanStoryFolder(dir, { read }), /EACCES/);
  assert.deepEqual(await listFiles(dir), AFTER_FAILURE);
});

test('TC-852 a wrong SHA-256 after the decompression keeps the files of the archive and leaves no temp file', async (t) => {
  const dir = await story(t);
  await assert.rejects(cleanStoryFolder(dir, { decompress: () => new PassThrough() }), /SHA-256/);
  assert.deepEqual(await listFiles(dir), AFTER_FAILURE);
});

test('TC-852 an aborted signal keeps the files of the archive and leaves no temp file', async (t) => {
  const dir = await story(t);
  await assert.rejects(cleanStoryFolder(dir, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.deepEqual(await listFiles(dir), AFTER_FAILURE);
});

test('TC-852 a file that changed after it was read stays for the next run', async (t) => {
  const dir = await story(t);
  const read = async (path: string): Promise<Buffer> => {
    const data = await readFile(path);
    if (path.endsWith('decisions.md')) await writeFile(path, '# Decisions\nDEC-1\n');
    return data;
  };
  await cleanStoryFolder(dir, { read });
  assert.equal(await readFile(join(dir, 'decisions.md'), 'utf8'), '# Decisions\nDEC-1\n');
});

test('TC-853 a second run adds no archive, equal files are only deleted and a new file goes to the next archive', async (t) => {
  const dir = await story(t);
  await cleanStoryFolder(dir, {});
  assert.equal(await cleanStoryFolder(dir, {}), undefined);
  // The state after a crash that came after the rename: some files are still there.
  await writeFiles(dir, { 'decisions.md': ARCHIVED['decisions.md'] ?? '', 'spec/index.md': ARCHIVED['spec/index.md'] ?? '', 'new.md': 'new\n', '.story-archive.0a1b2c3d4e5f.tmp': 'half' });
  const result = await cleanStoryFolder(dir, {});
  assert.equal(result?.archivedFiles, 1);
  assert.deepEqual(await listFiles(dir), ['logs/run-log.jsonl', 'story-archive-2.tar.br', 'story-archive.tar.br', 'story.md']);
  assert.deepEqual(await archiveFiles(join(dir, 'story-archive-2.tar.br')), { 'new.md': 'new\n' });
  await writeFiles(dir, { 'decisions.md': 'changed\n' });
  await cleanStoryFolder(dir, {});
  assert.deepEqual(await archiveFiles(join(dir, 'story-archive-3.tar.br')), { 'decisions.md': 'changed\n' });
  assert.deepEqual(await archiveFiles(join(dir, 'story-archive.tar.br')), ARCHIVED);
});

test('TC-853 a run with only equal files writes no archive, and an archive that cannot be read keeps the files', async (t) => {
  const dir = await story(t);
  await cleanStoryFolder(dir, {});
  await writeFiles(dir, { 'decisions.md': ARCHIVED['decisions.md'] ?? '' });
  const result = await cleanStoryFolder(dir, {});
  assert.equal(result?.archivedFiles, 0);
  assert.deepEqual(await listFiles(dir), ['logs/run-log.jsonl', 'story-archive.tar.br', 'story.md']);
  await writeFile(join(dir, 'story-archive.tar.br'), 'not brotli');
  await writeFiles(dir, { 'decisions.md': 'x' });
  await assert.rejects(cleanStoryFolder(dir, {}));
  assert.equal(await readFile(join(dir, 'decisions.md'), 'utf8'), 'x');
});

test('TC-854 a link in a run folder is deleted and its target outside is not changed', async (t) => {
  const dir = await story(t);
  const outside = await tempDir(t);
  await writeFiles(outside, { 'keep.txt': 'keep' });
  const link = join(dir, 'logs', 'agents', 'TASK-0001-analyze-1', 'out');
  await symlink(outside, link, directoryLinkType());
  await cleanStoryFolder(dir, {});
  assert.equal(await exists(link), false);
  assert.deepEqual(await listFiles(outside), ['keep.txt']);
  assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(await archiveFiles(join(dir, 'story-archive.tar.br')), ARCHIVED);
});

test('TC-854 a story folder that is a link does not change', async (t) => {
  const dir = await story(t);
  const link = join(await tempDir(t), 'TASK-0001');
  await symlink(dir, link, directoryLinkType());
  const before = await listFiles(dir);
  assert.equal(await cleanStoryFolder(link, {}), undefined);
  assert.deepEqual(await listFiles(dir), before);
});

test('TC-854 a special file is deleted and not read', { skip: process.platform === 'win32' ? 'no FIFO on Windows' : false }, async (t) => {
  const dir = await story(t);
  const fifo = join(dir, 'logs', 'agents', 'TASK-0001-analyze-1', 'pipe');
  assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
  await cleanStoryFolder(dir, {});
  assert.equal(await exists(fifo), false);
});

test('TC-850 a file name that not every system can write stays where it is', { skip: process.platform === 'win32' ? 'Windows cannot make such a name' : false }, async (t) => {
  const dir = await story(t);
  await writeFiles(dir, { 'logs/agents/TASK-0001-analyze-1/at 10:00.txt': 'a', 'logs/agents/TASK-0001-analyze-1/back\\slash.txt': 'b' });
  await cleanStoryFolder(dir, {});
  assert.deepEqual(await listFiles(dir), ['logs/agents/TASK-0001-analyze-1/at 10:00.txt', 'logs/agents/TASK-0001-analyze-1/back\\slash.txt', 'logs/run-log.jsonl', 'story-archive.tar.br', 'story.md']);
  assert.equal(await cleanStoryFolder(dir, {}), undefined);
});

test('TC-858 unpack writes the files of all archives in number order with equal bytes', async (t) => {
  const dir = await story(t);
  await cleanStoryFolder(dir, {});
  await writeFiles(dir, { 'decisions.md': 'newer\n' });
  await cleanStoryFolder(dir, {});
  const target = join(await tempDir(t), 'unpacked', 'TASK-0001');
  assert.equal(await unpackStory(dir, target), Object.keys(ARCHIVED).length);
  assert.deepEqual(await listFiles(target), Object.keys(ARCHIVED).sort());
  for (const [name, content] of Object.entries({ ...ARCHIVED, 'decisions.md': 'newer\n' })) {
    assert.equal(await readFile(join(target, name), 'utf8'), content, name);
  }
  assert.ok((await stat(join(target, 'decisions.md'))).mtimeMs > 0);
});

test('TC-858 unpack refuses an existing target, a folder without an archive and an entry that leaves the target', async (t) => {
  const dir = await story(t);
  const root = await tempDir(t);
  await assert.rejects(unpackStory(dir, join(root, 'none')), /no archive/);
  await cleanStoryFolder(dir, {});
  const taken = join(root, 'taken');
  await mkdir(taken);
  await assert.rejects(unpackStory(dir, taken), /already exists/);
  assert.deepEqual(await readdir(taken), []);
  for (const name of ['../x', '/etc/x', 'a/../../x', 'a\\x', 'c:x']) {
    const data = Buffer.from('bad');
    const good = Buffer.from('good');
    const tar = Buffer.concat([tarHeader('good.txt', good.length, 0), good, tarPadding(good.length), tarHeader(name, data.length, 0), data, tarPadding(data.length), TAR_END]);
    await writeFile(join(dir, 'story-archive-2.tar.br'), brotliCompressSync(tar));
    const target = join(root, 'target');
    await assert.rejects(unpackStory(dir, target), /not allowed/, name);
    assert.equal(await exists(target), false, name);
    assert.deepEqual(await readdir(root), ['taken'], name);
  }
});
