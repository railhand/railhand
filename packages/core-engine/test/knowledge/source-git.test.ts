import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import type { RepoRef } from '../../src/knowledge/types.ts';

const REAL_URL = 'https://github.yourcompany.example/team-a/demo-service.git';
const GIT_ENV = { GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1' };

async function commitAll(dir: string, message: string): Promise<string> {
  await runGit(['add', '.'], { cwd: dir });
  await runGit(['commit', '-m', message], { cwd: dir });
  return (await runGit(['rev-parse', 'HEAD'], { cwd: dir })).trim();
}

/** A local repository on a feature branch with uncommitted changes, and a bare repository with the same default branch. */
async function setup(t: Parameters<typeof tempDir>[0]): Promise<{ local: string; bare: string; root: string; first: string }> {
  const root = await tempDir(t);
  const local = join(root, 'local');
  const bare = join(root, 'remote.git');
  await runGit(['init', '-b', 'main', local]);
  await writeFile(join(local, 'pom.xml'), '<project/>\n');
  await writeFile(join(local, 'README.md'), '# Demo\n');
  const first = await commitAll(local, 'first');
  await runGit(['init', '--bare', '-b', 'main', bare]);
  await runGit(['push', bare, 'main'], { cwd: local });
  await runGit(['checkout', '-b', 'feature-x'], { cwd: local });
  await writeFile(join(local, 'feature.txt'), 'f\n');
  await commitAll(local, 'feature');
  await writeFile(join(local, 'dirty.txt'), 'uncommitted\n');
  return { local, bare, root, first };
}

test('TC-526 source is a full clone of the default branch, origin is the real remote and the user checkout stays', async (t) => {
  const { local, root, first } = await setup(t);
  const before = await runGit(['status', '--porcelain', '--branch'], { cwd: local });
  const source = join(root, 'work', 'repos', 'demo', 'source');
  const repo: RepoRef = { name: 'demo', sourceUrl: local, remoteUrl: REAL_URL, defaultBranch: 'main', gitEnv: GIT_ENV };
  const git = createSourceGit();
  const commit = await git.sync(repo, source);
  assert.equal(commit, first);
  assert.equal((await stat(join(source, '.git'))).isDirectory(), true);
  assert.equal((await runGit(['remote', 'get-url', 'origin'], { cwd: source })).trim(), REAL_URL);
  assert.equal((await runGit(['rev-parse', '--is-shallow-repository'], { cwd: source })).trim(), 'false');
  assert.equal((await runGit(['branch', '--show-current'], { cwd: source })).trim(), 'main');
  await assert.rejects(stat(join(source, 'feature.txt')));
  assert.equal(await runGit(['status', '--porcelain', '--branch'], { cwd: local }), before);
  assert.deepEqual((await git.listFiles(source, 'main')).sort(), ['README.md', 'pom.xml']);
  assert.equal((await git.readFile(source, 'pom.xml')).toString(), '<project/>\n');
});

test('TC-526 the next sync fetches from origin, resets the clone and removes stray files', async (t) => {
  const { local, bare, root } = await setup(t);
  const source = join(root, 'work', 'repos', 'demo', 'source');
  const git = createSourceGit();
  const repo: RepoRef = { name: 'demo', sourceUrl: local, remoteUrl: bare, defaultBranch: 'main', gitEnv: GIT_ENV };
  const first = await git.sync(repo, source);
  await writeFile(join(source, 'stray.txt'), 'x');
  await writeFile(join(source, 'pom.xml'), 'changed');
  const other = join(root, 'other');
  await runGit(['clone', bare, other]);
  await writeFile(join(other, 'pom.xml'), '<project>2</project>\n');
  await writeFile(join(other, 'docs.md'), 'new');
  await rm(join(other, 'README.md'));
  const next = await commitAll(other, 'second');
  await runGit(['push', 'origin', 'main'], { cwd: other });
  const second = await git.sync(repo, source);
  assert.notEqual(second, first);
  assert.equal(second, next);
  assert.equal(await readFile(join(source, 'pom.xml'), 'utf8'), '<project>2</project>\n');
  await assert.rejects(stat(join(source, 'stray.txt')));
  const history = await git.history(source, first, second, ['pom.xml', 'docs.md', 'README.md', 'gone.xml']);
  assert.match(history.log, /second/);
  assert.match(history.diff, /project>2/);
  assert.deepEqual(history.added, ['docs.md']);
  assert.deepEqual(history.deleted, ['README.md']);
});

test('TC-507 history survives a commit that is not in the clone', async (t) => {
  const { local, root } = await setup(t);
  const source = join(root, 'work', 'source');
  const git = createSourceGit();
  const repo: RepoRef = { name: 'demo', sourceUrl: local, defaultBranch: 'main', gitEnv: GIT_ENV };
  const head = await git.sync(repo, source);
  const missing = await git.history(source, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', head, ['pom.xml']);
  assert.match(missing.log, /not available/);
  assert.deepEqual(missing.added, []);
});

/** A bare repository with one commit whose README names it. */
async function namedRemote(root: string, name: string): Promise<string> {
  const work = join(root, `${name}-work`);
  const bare = join(root, `${name}.git`);
  await runGit(['init', '-b', 'main', work]);
  await writeFile(join(work, 'README.md'), `${name}\n`);
  await commitAll(work, name);
  await runGit(['clone', '--bare', work, bare]);
  return bare;
}

test('TC-866 a source clone of another repository is cloned again and never read', async (t) => {
  const root = await tempDir(t);
  const dir = join(root, 'source');
  const git = createSourceGit();
  const repo = async (name: string): Promise<RepoRef> => ({ name: 'lib', sourceUrl: await namedRemote(root, name), defaultBranch: 'main', gitEnv: GIT_ENV });
  const [first, second] = [await repo('team-a'), await repo('team-b')];
  await git.sync(first, dir);
  await git.sync(second, dir);
  assert.equal(await readFile(join(dir, 'README.md'), 'utf8'), 'team-b\n');
  assert.equal((await runGit(['config', '--get', 'remote.origin.url'], { cwd: dir })).trim(), second.sourceUrl);
});

test('a git lock file that a kill left does not block the source clone', async (t) => {
  const { local, root, first } = await setup(t);
  const source = join(root, 'work', 'source');
  const git = createSourceGit();
  const repo: RepoRef = { name: 'demo', sourceUrl: local, defaultBranch: 'main', gitEnv: GIT_ENV };
  await git.sync(repo, source);
  await writeFile(join(source, '.git', 'index.lock'), '');
  assert.equal(await git.sync(repo, source), first);
  await assert.rejects(stat(join(source, '.git', 'index.lock')));
  // A lock of a ref makes the fetch fail, when the branch of the remote moved.
  await runGit(['checkout', 'main'], { cwd: local });
  await writeFile(join(local, 'pom.xml'), '<project>2</project>\n');
  const next = await commitAll(local, 'second');
  await mkdir(join(source, '.git', 'refs', 'remotes', 'origin'), { recursive: true });
  await writeFile(join(source, '.git', 'refs', 'remotes', 'origin', 'main.lock'), '');
  assert.equal(await git.sync(repo, source), next);
  assert.equal(await readFile(join(source, 'pom.xml'), 'utf8'), '<project>2</project>\n');
});

test('a clone removes the temporary folders that a killed clone of the same repository left', async (t) => {
  const { local, root } = await setup(t);
  const work = join(root, 'work');
  for (const name of ['.source.0123abcd.tmp', '.other.0123abcd.tmp', '.source.old.0123abcd.tmp']) await mkdir(join(work, name), { recursive: true });
  await createSourceGit().sync({ name: 'demo', sourceUrl: local, defaultBranch: 'main', gitEnv: GIT_ENV }, join(work, 'source'));
  // A folder of another repository can belong to a clone that runs now.
  assert.deepEqual((await readdir(work)).sort(), ['.other.0123abcd.tmp', '.source.old.0123abcd.tmp', 'source']);
});
