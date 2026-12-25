import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { Masker } from '../../src/log/mask.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { sourceDirOf } from '../../src/knowledge/kinds.ts';
import { ensureStoryDir, ensureWorkDir, safeSegment, workPaths } from '../../src/work/layout.ts';

async function isDir(path: string): Promise<boolean> {
  return stat(path).then((entry) => entry.isDirectory(), () => false);
}

test('TC-811 workPaths follows the layout of section 3.2 and ensureWorkDir makes the folders', async (t) => {
  const workDir = await tempDir(t);
  const paths = workPaths(workDir);
  assert.equal(paths.lockFile, join(workDir, '.lock'));
  assert.equal(paths.heartbeatFile, join(workDir, 'heartbeat'));
  assert.equal(paths.processLog, join(workDir, 'logs', 'process.jsonl'));
  assert.equal(paths.moduleDir('github'), join(workDir, 'modules', 'github'));
  assert.equal(paths.checkoutDir('TASK-0001-01'), join(workDir, 'checkouts', 'TASK-0001-01'));
  assert.equal(paths.runLog('TASK-0001'), join(workDir, 'stories', 'TASK-0001', 'logs', 'run-log.jsonl'));
  assert.equal(paths.subTaskDir('TASK-0001', 'TASK-0001-01'), join(workDir, 'stories', 'TASK-0001', 'TASK-0001-01'));
  assert.equal(paths.repoDir('common-lib'), join(workDir, 'repos', 'common-lib'));
  assert.equal(paths.cloneDir('lib'), join(workDir, 'checkouts', '.clones', 'lib'));
  assert.equal(sourceDirOf(paths.checkoutsDir, 'lib'), join(workDir, 'checkouts', '.knowledge', 'lib'));
  await ensureWorkDir(workDir);
  for (const dir of [paths.requestsDir, paths.requestsDoneDir, paths.requestsFailedDir, paths.logsDir, paths.skillsDir]) {
    assert.ok(await isDir(dir), dir);
  }
  for (const dir of [paths.storiesDir, paths.reposDir, paths.checkoutsDir, paths.clonesDir, paths.modulesDir]) {
    assert.ok(await isDir(dir), dir);
  }
});

test('TC-811 a missing story folder is built again and its run log starts with a rebuilt event', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const options = { clock, masker: new Masker() };
  assert.equal(await ensureStoryDir(workDir, 'TASK-0001', { ...options, known: false }), 'created');
  assert.deepEqual(await readRunLog(workPaths(workDir).runLog('TASK-0001')), []);
  assert.equal(await ensureStoryDir(workDir, 'TASK-0001', { ...options, known: true }), 'exists');
  await rm(workPaths(workDir).storyDir('TASK-0001'), { recursive: true });
  assert.equal(await ensureStoryDir(workDir, 'TASK-0001', { ...options, known: true }), 'rebuilt');
  const events = await readRunLog(workPaths(workDir).runLog('TASK-0001'));
  assert.equal(events.length, 1);
  const event = events[0] as Record<string, unknown>;
  assert.equal(event.kind, 'rebuilt');
  assert.equal(event.storyKey, 'TASK-0001');
  assert.equal(event.time, '2026-10-28T10:00:00.000Z');
});

test('TC-811 safeSegment accepts keys and names and rejects path tricks', () => {
  for (const good of ['TASK-0001', 'TASK-0001-01', 'common-lib', 'team-b--common-lib', 'a.b_c']) assert.equal(safeSegment(good), good);
  for (const bad of ['', '..', '.', 'a/b', 'a\\b', '../x', '.hidden', 'a b', 'C:x']) {
    assert.throws(() => safeSegment(bad), { name: 'OrchError', kind: 'permanent' }, bad);
  }
});

test('TC-836 a given checkouts folder replaces <workDir>/checkouts for all managed clones', async (t) => {
  const workDir = await tempDir(t);
  const root = await tempDir(t);
  const paths = workPaths(workDir, join(root, 'railhand-checkouts'));
  assert.equal(paths.checkoutsDir, join(root, 'railhand-checkouts'));
  assert.equal(paths.checkoutDir('TASK-0001-01'), join(root, 'railhand-checkouts', 'TASK-0001-01'));
  assert.equal(paths.cloneDir('lib'), join(root, 'railhand-checkouts', '.clones', 'lib'));
  assert.throws(() => paths.checkoutDir('../escape'), { name: 'OrchError' });
  await ensureWorkDir(workDir);
  assert.equal(await isDir(workPaths(workDir).checkoutsDir), true);
});

test('TC-357 one managed clone root holds part checkouts, related clones and knowledge source clones', async (t) => {
  const workDir = await tempDir(t);
  const root = join(await tempDir(t), 'railhand-checkouts');
  const paths = workPaths(workDir, root);
  assert.equal(paths.checkoutDir('TASK-0001-01'), join(root, 'TASK-0001-01'));
  assert.equal(paths.cloneDir('public--org--lib'), join(root, '.clones', 'public--org--lib'));
  assert.equal(sourceDirOf(paths.checkoutsDir, 'lib'), join(root, '.knowledge', 'lib'));
  assert.notEqual(paths.cloneDir('public--org--lib'), join(workDir, 'clones', 'public--org--lib'));
  assert.notEqual(sourceDirOf(paths.checkoutsDir, 'lib'), join(workDir, 'repos', 'lib', 'source'));
});

test('TC-357 ensureWorkDir with a configured root does not create the fallback checkouts folder', async (t) => {
  const workDir = await tempDir(t);
  const root = join(await tempDir(t), 'railhand-checkouts');
  await ensureWorkDir(workDir, root);
  assert.equal(await isDir(root), true);
  assert.equal(await isDir(join(root, '.clones')), true);
  assert.equal(await isDir(join(workDir, 'checkouts')), false);
});
