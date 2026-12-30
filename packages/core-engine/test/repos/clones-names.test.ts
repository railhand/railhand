import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { Clones } from '../../src/repos/clones.ts';
import { RepoNames } from '../../src/repos/names.ts';
import { workPaths } from '../../src/work/layout.ts';

const SIZES: Record<string, number> = { big: 3000, mid: 2500, small: 100 };

async function makeClone(workDir: string, name: string, usedAt: string): Promise<void> {
  const git = join(workPaths(workDir).clonesDir, name, '.git');
  await mkdir(git, { recursive: true });
  await writeFile(join(git, '.railhand-used'), usedAt);
}

test('TC-824 the least recently used clone is deleted first until the cache is under the limit', async (t) => {
  const workDir = await tempDir(t);
  await makeClone(workDir, 'big', '2026-10-20T10:00:00.000Z');
  await makeClone(workDir, 'mid', '2026-10-10T10:00:00.000Z');
  await makeClone(workDir, 'small', '2026-10-25T10:00:00.000Z');
  const sizeOf = (dir: string): Promise<number> => Promise.resolve(SIZES[dir.split(/[/\\]/).at(-1) ?? ''] ?? 0);
  const clones = new Clones({ cloneRoot: join(workDir, 'checkouts'), clock: fixedClock('2026-10-28T10:00:00Z'), sizeOf });
  const deleted = await clones.trim(5000);
  assert.deepEqual(deleted, ['mid']);
  assert.equal(await stat(clones.pathOf('mid')).then(() => true, () => false), false);
  assert.equal(await stat(clones.pathOf('big')).then(() => true, () => false), true);
});

test('TC-824 the clone that is in use now is never deleted, and a cache under the limit stays', async (t) => {
  const workDir = await tempDir(t);
  await makeClone(workDir, 'big', '2026-10-01T10:00:00.000Z');
  await makeClone(workDir, 'mid', '2026-10-02T10:00:00.000Z');
  const sizeOf = (dir: string): Promise<number> => Promise.resolve(SIZES[dir.split(/[/\\]/).at(-1) ?? ''] ?? 0);
  const clones = new Clones({ cloneRoot: join(workDir, 'checkouts'), clock: fixedClock('2026-10-28T10:00:00Z'), sizeOf });
  assert.deepEqual(await clones.trim(6000), []);
  assert.deepEqual(await clones.trim(2600, 'big'), ['mid']);
});

test('TC-812 two repositories with the same name get the folders common-lib and team-b--common-lib, and a restart keeps them', async (t) => {
  const workDir = await tempDir(t);
  const names = new RepoNames(workDir, join(workDir, 'checkouts'));
  await names.load();
  assert.equal(await names.assign('github:team-a/common-lib', 'https://github.yourcompany.example/team-a/common-lib.git'), 'common-lib');
  assert.equal(await names.assign('github:team-b/common-lib'), 'team-b--common-lib');
  assert.equal(await names.assign('github:team-a/common-lib'), 'common-lib');
  const text = await readFile(join(workPaths(workDir).repoDir('team-b--common-lib'), 'repository.md'), 'utf8');
  assert.match(text, /\[\[knowledge\/profile\]\]/);
  assert.match(text, /repository: github:team-b\/common-lib/);
  const restarted = new RepoNames(workDir, join(workDir, 'checkouts'));
  await restarted.load();
  assert.equal(restarted.folderOf('github:team-a/common-lib'), 'common-lib');
  assert.equal(restarted.folderOf('github:team-b/common-lib'), 'team-b--common-lib');
  assert.equal(await restarted.assign('github:team-c/common-lib'), 'team-c--common-lib');
  assert.equal(restarted.folderOf('github:team-d/other'), 'other');
  assert.equal(await restarted.assign('not a repository'), 'not a repository');
});

test('TC-812 repositories never share a folder, also with other letter case or the same owner and name on another host', async (t) => {
  const workDir = await tempDir(t);
  const names = new RepoNames(workDir, join(workDir, 'checkouts'));
  await names.load();
  assert.equal(await names.assign('github:team-a/common-lib'), 'common-lib');
  // Without a saved name, another repository must not get the folder of the first one.
  assert.equal(names.folderOf('github:team-b/Common-Lib'), 'team-b--Common-Lib');
  assert.equal(names.folderOf('github:team-b/common-lib'), 'team-b--common-lib');
  assert.equal(await names.assign('github:team-b/Common-Lib'), 'team-b--Common-Lib');
  assert.equal(await names.assign('ghe:team-b/common-lib'), 'ghe--team-b--common-lib');
  assert.equal(await names.assign('ghe:Team-B/common-lib'), 'ghe--Team-B--common-lib--2');
  const restarted = new RepoNames(workDir, join(workDir, 'checkouts'));
  await restarted.load();
  assert.equal(restarted.folderOf('github:team-b/Common-Lib'), 'team-b--Common-Lib');
  assert.equal(restarted.folderOf('ghe:team-b/common-lib'), 'ghe--team-b--common-lib');
  assert.equal(await restarted.assign('github:team-c/COMMON-LIB'), 'team-c--COMMON-LIB');
});
