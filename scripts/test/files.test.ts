import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { listRepoFiles, readWorkspaceDirs } from '../lib/files.ts';
import { runCapture } from '../lib/run.ts';
import { makeTree, pkg } from './helpers.ts';

async function git(cwd: string, args: string[]): Promise<number> {
  return (await runCapture('git', args, cwd)).code;
}

test('listRepoFiles walks a folder and skips build and dependency folders', async (t) => {
  const root = await makeTree(t, {
    'a.txt': '1',
    'src/b.ts': '2',
    'node_modules/x/c.js': '3',
    'dist/d.js': '4',
    'packages/p/dist/e.js': '5',
    'coverage/f.txt': '6',
  });
  assert.deepEqual(await listRepoFiles(root), ['a.txt', 'src/b.ts']);
});

test('listRepoFiles uses git and respects .gitignore', async (t) => {
  const root = await makeTree(t, {
    '.gitignore': 'ignored.txt\n',
    'tracked.txt': '1',
    'untracked.txt': '2',
    'ignored.txt': '3',
    'gone.txt': '4',
  });
  if ((await git(root, ['init', '-q'])) !== 0) {
    t.skip('git is not available');
    return;
  }
  await git(root, ['add', 'tracked.txt', 'gone.txt', '.gitignore']);
  await rm(join(root, 'gone.txt'));
  assert.deepEqual(await listRepoFiles(root), ['.gitignore', 'tracked.txt', 'untracked.txt']);
});

test('readWorkspaceDirs expands folder patterns and plain folders', async (t) => {
  const root = await makeTree(t, {
    'package.json': pkg({ name: 'root', workspaces: ['packages/*', 'packages/modules/*', 'tools/one'] }),
    'packages/a/package.json': '{}',
    'packages/no-package-json/readme.txt': 'x',
    'packages/modules/b/package.json': '{}',
    'tools/one/package.json': '{}',
  });
  assert.deepEqual(await readWorkspaceDirs(root), ['packages/a', 'packages/modules/b', 'tools/one']);
});

test('readWorkspaceDirs returns an empty list when there are no workspaces or the folder is missing', async (t) => {
  const none = await makeTree(t, { 'package.json': pkg({ name: 'root' }) });
  assert.deepEqual(await readWorkspaceDirs(none), []);
  const missing = await makeTree(t, { 'package.json': pkg({ name: 'root', workspaces: ['nothing/*'] }) });
  assert.deepEqual(await readWorkspaceDirs(missing), []);
});

test('readWorkspaceDirs ignores a workspaces field that is not a list of strings', async (t) => {
  const mixed = await makeTree(t, { 'package.json': pkg({ name: 'root', workspaces: ['packages/a', 7] }), 'packages/a/package.json': '{}' });
  assert.deepEqual(await readWorkspaceDirs(mixed), []);
  const object = await makeTree(t, { 'package.json': pkg({ name: 'root', workspaces: { packages: ['packages/a'] } }), 'packages/a/package.json': '{}' });
  assert.deepEqual(await readWorkspaceDirs(object), []);
});
