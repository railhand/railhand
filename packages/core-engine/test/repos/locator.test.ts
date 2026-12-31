import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, symlink, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { directoryLinkType, FakeCodeHost, fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import type { TestContext } from 'node:test';
import { RepositoryLocator } from '../../src/repos/locator.ts';
import type { GitCall } from '../../src/repos/locator.ts';

const CONFIG = { roots: [] as string[], pullDefaultBranch: true, catalog: {} as Record<string, string>, cacheMaxMb: 5000 };

interface Fixture {
  root: string;
  workDir: string;
  /** The folder of the target repository, its parent holds the related one. */
  target: string;
  related: string;
  remote: string;
}

/** A target repository and a related repository `lib` next to it. `lib` has a bare remote with two commits. */
async function fixture(t: TestContext): Promise<Fixture> {
  const root = await tempDir(t);
  const remote = join(root, 'remote', 'lib.git');
  const related = join(root, 'dev', 'lib');
  const target = join(root, 'dev', 'app');
  await mkdir(join(root, 'dev'), { recursive: true });
  await runGit(['init', '--bare', '-b', 'main', remote]);
  await runGit(['init', '-b', 'main', related]);
  await writeFile(join(related, 'README.md'), 'one\n');
  await runGit(['add', '.'], { cwd: related });
  await runGit(['commit', '-m', 'first'], { cwd: related });
  await runGit(['remote', 'add', 'origin', remote], { cwd: related });
  await runGit(['push', '-u', 'origin', 'main'], { cwd: related });
  await runGit(['init', '-b', 'main', target]);
  return { root, workDir: join(root, 'work'), target, related, remote };
}

function recorder(calls: string[][]): GitCall {
  return (args, cwd) => {
    calls.push(args);
    return runGit(args, { cwd });
  };
}

function logger(lines: string[]) {
  const write = (level: string) => (msg: string) => void lines.push(`${level}:${msg}`);
  return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') };
}

test('TC-822 a related repository on the default branch with a clean tree is pulled', async (t) => {
  const f = await fixture(t);
  const calls: string[][] = [];
  const locator = new RepositoryLocator({ cloneRoot: join(f.workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [], config: CONFIG, git: recorder(calls) });
  const found = await locator.locate('lib', { targetPath: f.target });
  assert.ok(found !== undefined);
  assert.equal(found.path, f.related);
  assert.equal(found.readFromRemote, false);
  assert.ok(calls.some((args) => args[0] === 'pull' && args.includes('--ff-only')));
  assert.equal(await locator.readFile(found, 'README.md'), 'one\n');
});

test('TC-822 a related repository on a feature branch is not changed, fetch and git show are used, a warning is logged', async (t) => {
  const f = await fixture(t);
  await runGit(['checkout', '-b', 'feature'], { cwd: f.related });
  await writeFile(join(f.related, 'README.md'), 'feature work\n');
  await runGit(['commit', '-am', 'feature'], { cwd: f.related });
  const calls: string[][] = [];
  const lines: string[] = [];
  const locator = new RepositoryLocator({ cloneRoot: join(f.workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), logger: logger(lines), hosts: [], config: { ...CONFIG, roots: [join(f.root, 'dev')] }, git: recorder(calls) });
  const found = await locator.locate('lib', {});
  assert.ok(found !== undefined);
  assert.equal(found.readFromRemote, true);
  assert.equal(await runGit(['branch', '--show-current'], { cwd: f.related }).then((text) => text.trim()), 'feature');
  assert.equal(await readFile(join(f.related, 'README.md'), 'utf8'), 'feature work\n');
  assert.equal(await locator.readFile(found, 'README.md'), 'one\n');
  assert.ok(calls.some((args) => args[0] === 'fetch'));
  assert.ok(calls.some((args) => args[0] === 'show' && args[1] === 'origin/main:README.md'));
  assert.ok(!calls.some((args) => args[0] === 'pull'));
  assert.ok(lines.some((line) => line.startsWith('warn:')));
});

test('TC-822 a repository is also found by the URL of origin when its folder has another name', async (t) => {
  const f = await fixture(t);
  const renamed = join(f.root, 'other', 'lib-work');
  await mkdir(join(f.root, 'other'), { recursive: true });
  await runGit(['clone', f.remote, renamed]);
  const locator = new RepositoryLocator({ cloneRoot: join(f.workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [], config: { ...CONFIG, roots: [join(f.root, 'other')] } });
  const found = await locator.locate('lib', {});
  assert.equal(found?.path, renamed);
});

test('TC-823 a repository that is not found locally comes from the catalog as a shallow clone in the managed root', async (t) => {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos: [{ hostId: 'public', owner: 'org', name: 'lib' }] });
  const workDir = join(root, 'work');
  const locator = new RepositoryLocator({ cloneRoot: join(workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [host], config: { ...CONFIG, catalog: { lib: 'public:org/lib' } } });
  const found = await locator.locate('lib', {});
  assert.ok(found !== undefined);
  assert.equal(found.origin, 'clone');
  assert.equal(found.path, join(workDir, 'checkouts', '.clones', 'public--org--lib'));
  assert.equal((await runGit(['rev-parse', '--is-shallow-repository'], { cwd: join(workDir, 'checkouts', '.clones', 'public--org--lib') })).trim(), 'true');
  assert.equal((await stat(join(workDir, 'checkouts', '.clones', 'public--org--lib', 'README.md'))).isFile(), true);
  const again = await locator.locate('lib', {});
  assert.equal(again?.path, found.path);
});

test('TC-357 the locator puts the related clone cache in the configured managed root', async (t) => {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos: [{ hostId: 'public', owner: 'org', name: 'lib' }] });
  const clonesDir = join(root, 'railhand-checkouts', '.clones');
  const locator = new RepositoryLocator({ cloneRoot: join(root, 'railhand-checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [host], config: { ...CONFIG, catalog: { lib: 'public:org/lib' } } });
  const found = await locator.locate('lib', {});
  assert.equal(found?.path, join(clonesDir, 'public--org--lib'));
  assert.equal(await stat(join(clonesDir, 'public--org--lib', 'README.md')).then((entry) => entry.isFile()), true);
});

test('TC-823 the mode service skips the local search and uses the code search of the hosts', async (t) => {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos: [{ hostId: 'public', owner: 'org', name: 'lib' }] });
  host.setSearchHits([{ repo: { hostId: 'public', owner: 'org', name: 'lib' }, path: 'README.md' }]);
  const locator = new RepositoryLocator({ cloneRoot: join(root, 'work', 'checkouts'), mode: 'service', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [host], config: CONFIG });
  assert.equal((await locator.locate('lib', {}))?.origin, 'clone');
  assert.equal(await locator.locate('missing', {}), undefined);
});

test('TC-825 the 11th code search in one minute waits until the minute ends', async (t) => {
  const root = await tempDir(t);
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const host = await FakeCodeHost.create({ dir: join(root, 'host'), hostId: 'public', repos: [] });
  const locator = new RepositoryLocator({ cloneRoot: join(root, 'work', 'checkouts'), mode: 'service', clock, hosts: [host], config: CONFIG });
  for (let index = 0; index < 10; index += 1) await locator.locate(`none-${String(index)}`, {});
  assert.equal(host.calls.of('searchCode').length, 10);
  const eleventh = locator.locate('none-10', {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clock.pendingSleeps(), 1);
  assert.equal(host.calls.of('searchCode').length, 10);
  clock.advance(60_000);
  await eleventh;
  assert.equal(host.calls.of('searchCode').length, 11);
});

test('TC-822 locate rejects path traversal names in local search', async (t) => {
  const f = await fixture(t);
  const outside = join(f.root, 'outside');
  await runGit(['init', '-b', 'main', outside]);
  const locator = new RepositoryLocator({ cloneRoot: join(f.workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [], config: { ...CONFIG, roots: [join(f.root, 'dev')] } });
  assert.equal(await locator.locate('../outside', {}), undefined);
  assert.equal(await locator.locate('..\\outside', {}), undefined);
});

test('TC-822 a clone of the orchestrator is never taken for a repository of the user', async (t) => {
  const f = await fixture(t);
  const cloneRoot = join(f.root, 'dev', 'railhand-checkouts');
  const managed = join(cloneRoot, '.knowledge', 'lib');
  await runGit(['clone', f.remote, managed]);
  const calls: string[][] = [];
  const config = { ...CONFIG, roots: [join(f.root, 'dev')] };
  const locator = new RepositoryLocator({ cloneRoot, mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [], config, git: recorder(calls) });
  // The target repository is a clone of the orchestrator too, so its parent folder holds other clones of the orchestrator.
  assert.equal((await locator.locate('lib', { targetPath: join(cloneRoot, '.knowledge', 'app') }))?.path, f.related);
  assert.equal((await locator.locate('lib', { targetPath: join(cloneRoot, 'TASK-0001-01') }))?.path, f.related);
  const alone = new RepositoryLocator({ cloneRoot, mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [], config: CONFIG });
  assert.equal(await alone.locate('lib', { targetPath: join(cloneRoot, '.knowledge', 'app') }), undefined);
});

test('TC-822 a failed pull or fetch keeps the repository, reads the last fetched origin and logs a warning', async (t) => {
  const f = await fixture(t);
  // A local commit on `main` and another one on the remote: `git pull --ff-only` fails.
  const other = join(f.root, 'other-clone');
  await runGit(['clone', f.remote, other]);
  await writeFile(join(other, 'README.md'), 'from the remote\n');
  await runGit(['commit', '-am', 'remote work'], { cwd: other });
  await runGit(['push', 'origin', 'main'], { cwd: other });
  await writeFile(join(f.related, 'local.txt'), 'local work\n');
  await runGit(['add', '.'], { cwd: f.related });
  await runGit(['commit', '-m', 'local work'], { cwd: f.related });
  const lines: string[] = [];
  const locator = new RepositoryLocator({ cloneRoot: join(f.workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), logger: logger(lines), hosts: [], config: CONFIG });
  const diverged = await locator.locate('lib', { targetPath: f.target });
  assert.ok(diverged !== undefined);
  assert.equal(diverged.readFromRemote, true);
  assert.equal(await locator.readFile(diverged, 'README.md'), 'from the remote\n');
  assert.equal(await readFile(join(f.related, 'README.md'), 'utf8').then((text) => text.replaceAll('\r\n', '\n')), 'one\n');
  // The remote is gone and the branch is another one: `git fetch` fails.
  await runGit(['checkout', '-b', 'feature'], { cwd: f.related });
  await runGit(['remote', 'set-url', 'origin', join(f.root, 'moved.git')], { cwd: f.related });
  const offline = await locator.locate('lib', { targetPath: f.target });
  assert.equal(offline?.readFromRemote, true);
  assert.equal(lines.filter((line) => line.startsWith('warn:The related repository could not be updated')).length, 2);
});

test('readFile refuses a path that a linked folder takes out of the related repository (AC-808.6, D-37)', async (t) => {
  const f = await fixture(t);
  const outside = join(f.root, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'secret.txt'), 'secret\n');
  await symlink(outside, join(f.related, 'out'), directoryLinkType());
  const locator = new RepositoryLocator({ cloneRoot: join(f.workDir, 'checkouts'), mode: 'local', clock: fixedClock('2026-10-28T10:00:00Z'), hosts: [], config: CONFIG });
  const found = { name: 'lib', path: f.related, origin: 'local' as const, readFromRemote: false, defaultBranch: 'main' };
  await assert.rejects(locator.readFile(found, 'out/secret.txt'), /not a regular file inside/);
});
