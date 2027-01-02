import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { RunMode } from '@railhand/core-api';
import { directoryLinkType, FakeCodeHost, fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { StoryRepositories } from '../../src/repos/story-repositories.ts';

const HOST = 'https://github.yourcompany.example';
const KEY = 'TASK-0001';

interface Fixture {
  root: string;
  home: string;
  workDir: string;
  cloneRoot: string;
  host: FakeCodeHost;
  make(mode?: RunMode): StoryRepositories;
}

async function fixture(t: TestContext): Promise<Fixture> {
  // `realpath`, because the temp folder of macOS is behind a link and the paths of the result are real paths.
  const root = await realpath(await tempDir(t));
  const home = join(root, 'home');
  const workDir = join(home, '.railhand', 'work');
  const cloneRoot = join(workDir, 'checkouts');
  await mkdir(workDir, { recursive: true });
  const repos = ['sample', 'lib', 'a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ hostId: 'github', owner: 'yourcompany', name }));
  const host = await FakeCodeHost.create({ dir: join(root, 'remote'), hostId: 'github', repos });
  const make = (mode: RunMode = 'local'): StoryRepositories => new StoryRepositories({ cloneRoot, workDir, mode, home, hosts: [host], catalog: {}, clock: fixedClock('2026-10-28T10:00:00Z') });
  return { root, home, workDir, cloneRoot, host, make };
}

async function repository(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  await runGit(['init', '-b', 'main', dir]);
  await writeFile(join(dir, 'README.md'), 'first\n');
  await runGit(['add', '.'], { cwd: dir });
  await runGit(['commit', '-m', 'first'], { cwd: dir });
  return dir;
}

/** The facts of a repository that a git write would change. */
async function stateOf(dir: string): Promise<string[]> {
  const git = (args: string[]): Promise<string> => runGit(args, { cwd: dir });
  return [await git(['rev-parse', 'HEAD']), await git(['branch', '--show-current']), await git(['status', '--porcelain']), await git(['for-each-ref'])];
}

test('TC-390 a folder of the story that is a repository on a feature branch is used as it is', async (t) => {
  const f = await fixture(t);
  const lib = await repository(join(f.home, 'dev', 'lib'));
  await runGit(['remote', 'add', 'origin', join(f.root, 'gone.git')], { cwd: lib });
  await runGit(['checkout', '-b', 'snapshot'], { cwd: lib });
  await writeFile(join(lib, 'README.md'), 'not committed\n');
  const before = await stateOf(lib);
  const found = await f.make().resolve(KEY, { folders: ['~/dev/lib'], repositories: [] });
  assert.deepEqual(found.direct, [{ name: 'lib', path: lib, origin: 'local', readFromRemote: false }]);
  assert.deepEqual([found.listed, found.notes], [[], []]);
  assert.deepEqual(await stateOf(lib), before);
  assert.equal(await readFile(join(lib, 'README.md'), 'utf8'), 'not committed\n');
  await assert.rejects(stat(join(lib, '.git', 'FETCH_HEAD')));
});

test('TC-391 in the modes service and github-actions a story opens no folder', async (t) => {
  const f = await fixture(t);
  const lib = await repository(join(f.home, 'dev', 'lib'));
  for (const mode of ['service', 'github-actions'] as const) {
    const found = await f.make(mode).resolve(KEY, { folders: [lib], repositories: [] });
    assert.deepEqual([found.direct, found.listed], [[], []]);
    assert.deepEqual(found.notes, [`${lib}: not opened, a story can name a local folder only in the mode local`]);
  }
});

test('TC-392 a folder that is too wide, private, relative or without a repository is not opened', async (t) => {
  const f = await fixture(t);
  await repository(join(f.workDir, 'private'));
  await mkdir(join(f.home, '.ssh'), { recursive: true });
  await writeFile(join(f.home, '.ssh', 'id'), 'secret\n');
  const cases: [string, RegExp][] = [
    [parse(f.root).root, /too wide/],
    [f.home, /too wide/],
    [f.root, /too wide/],
    ['~', /too wide/],
    ['../lib', /not an absolute path/],
    // A network path is refused before the file system is asked, because Windows would log in at that server.
    ['//yourcompany.example/share', /network path/],
    ['\\\\yourcompany.example\\share', /network path/],
    [join(f.home, 'nothing'), /does not exist/],
    [join(f.workDir, 'private'), /folder of Railhand/],
    [join(f.home, '.ssh'), /no git repository/],
  ];
  for (const [folder, reason] of cases) {
    const found = await f.make().resolve(KEY, { folders: [folder], repositories: [] });
    assert.deepEqual([found.direct, found.listed], [[], []], folder);
    assert.match(found.notes[0] ?? '', reason, folder);
  }
});

test('TC-392 a link to a folder of Railhand is resolved before the check and a linked sub folder is not listed', async (t) => {
  const f = await fixture(t);
  await repository(join(f.workDir, 'private'));
  const libs = join(f.home, 'libs');
  const other = await repository(join(f.root, 'other'));
  await repository(join(libs, 'lib'));
  await symlink(other, join(libs, 'linked'), directoryLinkType());
  await symlink(join(f.workDir, 'private'), join(f.home, 'shortcut'), directoryLinkType());
  const found = await f.make().resolve(KEY, { folders: [libs, join(f.home, 'shortcut')], repositories: [] });
  assert.deepEqual(found.listed.map((repo) => repo.name), ['lib']);
  assert.match(found.notes[0] ?? '', /shortcut: not opened.*folder of Railhand/);
});

test('TC-393 the repositories of a folder of the story are listed and found by their name or origin', async (t) => {
  const f = await fixture(t);
  const libs = join(f.home, 'libs');
  await repository(join(libs, 'client'));
  const renamed = await repository(join(libs, 'work-copy'));
  await runGit(['remote', 'add', 'origin', 'https://github.yourcompany.example/yourcompany/lib.git'], { cwd: renamed });
  await mkdir(join(libs, 'notes'), { recursive: true });
  const stories = f.make();
  const found = await stories.resolve(KEY, { folders: [libs], repositories: [] });
  assert.deepEqual(found.listed.map((repo) => repo.path), [join(libs, 'client'), renamed]);
  assert.equal((await stories.findByName(found.listed, 'client'))?.path, join(libs, 'client'));
  assert.equal((await stories.findByName(found.listed, 'lib'))?.path, renamed);
  assert.equal(await stories.findByName(found.listed, 'notes'), undefined);
});

test('TC-394 a repository link of a story gives a shallow clone for that story, without links and push', async (t) => {
  const f = await fixture(t);
  const ref = { hostId: 'github', owner: 'yourcompany', name: 'lib' };
  const work = join(f.root, 'seed');
  await runGit(['clone', f.host.bareRepoPath(ref), work]);
  await writeFile(join(f.root, 'target.txt'), '../../secret');
  const blob = (await runGit(['hash-object', '-w', join(f.root, 'target.txt')], { cwd: work })).trim();
  await runGit(['update-index', '--add', '--cacheinfo', `120000,${blob},link`], { cwd: work });
  await runGit(['commit', '-m', 'a link'], { cwd: work });
  await runGit(['push', 'origin', 'main'], { cwd: work });

  const found = await f.make().resolve(KEY, { folders: [], repositories: [`${HOST}/yourcompany/lib`, `${HOST}/yourcompany/sample`] }, 'github:yourcompany/sample');
  const path = join(f.cloneRoot, '.related', KEY, '.clones', 'github--yourcompany--lib');
  assert.deepEqual(found.direct, [{ name: 'lib', path, repo: ref, origin: 'clone', defaultBranch: 'main', readFromRemote: false }]);
  assert.deepEqual(found.notes, []);
  assert.equal((await runGit(['rev-parse', '--is-shallow-repository'], { cwd: path })).trim(), 'true');
  assert.equal((await lstat(join(path, 'link'))).isFile(), true);
  await assert.rejects(runGit(['push', 'origin', 'HEAD:refs/heads/agent'], { cwd: path }));
  assert.deepEqual(await f.host.branches(ref), ['main']);
});

test('TC-395 a clone of a story that an agent changed is reset and cleaned before its next use', async (t) => {
  const f = await fixture(t);
  const stories = f.make();
  const links = { folders: [], repositories: [`${HOST}/yourcompany/lib`] };
  const [first] = (await stories.resolve(KEY, links)).direct;
  assert.ok(first !== undefined);
  const original = await readFile(join(first.path, 'README.md'), 'utf8');
  await writeFile(join(first.path, 'README.md'), 'changed by an agent\n');
  await writeFile(join(first.path, 'added.txt'), 'new\n');
  await stories.resolve(KEY, links);
  assert.equal(await readFile(join(first.path, 'README.md'), 'utf8'), original);
  await assert.rejects(stat(join(first.path, 'added.txt')));
});

test('TC-477 a link that no configured host reads or that cannot be cloned is named as not available', async (t) => {
  const f = await fixture(t);
  const found = await f.make().resolve(KEY, { folders: [], repositories: ['https://example.invalid/other/repo', `${HOST}/yourcompany/missing`] });
  assert.deepEqual(found.direct, []);
  assert.deepEqual(found.notes, [
    'https://example.invalid/other/repo: not cloned, it is not a repository of a configured code host',
    `${HOST}/yourcompany/missing: not available, the clone failed`,
  ]);
  assert.deepEqual(f.host.calls.of('gitAuthEnv'), []);
});

test('TC-557 at most five folders and five repository links of a story are used', async (t) => {
  const f = await fixture(t);
  const folders: string[] = [];
  for (const name of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']) folders.push(await repository(join(f.home, 'dev', name)));
  const repositories = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => `${HOST}/yourcompany/${name}`);
  const found = await f.make().resolve(KEY, { folders, repositories });
  assert.deepEqual(found.direct.map((repo) => repo.name), ['r1', 'r2', 'r3', 'r4', 'r5', 'a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(found.notes, [
    `${folders[5] ?? ''}: skipped, a story can name at most 5 folders`,
    `${HOST}/yourcompany/f: skipped, a story can name at most 5 repositories`,
  ]);
});

test('TC-396 remove deletes the clones of one story only', async (t) => {
  const f = await fixture(t);
  const stories = f.make();
  const links = { folders: [], repositories: [`${HOST}/yourcompany/lib`] };
  await stories.resolve(KEY, links);
  await stories.resolve('TASK-0002', links);
  await stories.remove(KEY);
  await assert.rejects(stat(join(f.cloneRoot, '.related', KEY)));
  assert.equal((await stat(join(f.cloneRoot, '.related', 'TASK-0002'))).isDirectory(), true);
  await stories.remove('TASK-0003');
});
