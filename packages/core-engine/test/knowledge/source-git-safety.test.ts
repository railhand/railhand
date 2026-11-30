import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import { exec } from '../../src/platform/exec.ts';
import type { RepoRef } from '../../src/knowledge/types.ts';
import { CLEAN_GIT_ENV, makeEvil, makeRepo, ran } from '../actions/evil-checkout.ts';

const windows = process.platform === 'win32';

function repoRef(url: string): RepoRef {
  return { name: 'demo', sourceUrl: url, remoteUrl: url, defaultBranch: 'main', gitEnv: CLEAN_GIT_ENV };
}

test('the sync of the knowledge clone runs no hook, filter or config command that an agent wrote into it', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  const source = join(repo.markers, '..', 'source');
  const git = createSourceGit();
  await git.sync(repoRef(repo.remote), source);
  await makeEvil({ ...repo, checkout: source });
  await writeFile(join(repo.checkout, 'a.txt'), 'two\n');
  await runGit(['commit', '-am', 'second'], { cwd: repo.checkout });
  await runGit(['push', 'origin', 'main'], { cwd: repo.checkout });
  const commit = await git.sync(repoRef(repo.remote), source);
  assert.equal(commit, (await runGit(['rev-parse', 'HEAD'], { cwd: repo.checkout })).trim());
  assert.deepEqual(await git.listFiles(source, 'main'), ['a.txt']);
  const history = await git.history(source, `${commit}~1`, commit, ['a.txt']);
  assert.match(history.diff, /\+two/);
  assert.deepEqual(await ran(repo), []);
});

test('a symlink in the repository is not listed and not read', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  const secret = join(repo.markers, 'secret.txt');
  await writeFile(secret, 'TOKEN\n');
  await symlink(secret, join(repo.checkout, 'link.xml'));
  await symlink(repo.markers, join(repo.checkout, 'linkdir'));
  await runGit(['add', '.'], { cwd: repo.checkout });
  await runGit(['commit', '-m', 'links'], { cwd: repo.checkout });
  await runGit(['push', 'origin', 'main'], { cwd: repo.checkout });
  const source = join(repo.markers, '..', 'source');
  const git = createSourceGit();
  await git.sync(repoRef(repo.remote), source);
  assert.deepEqual(await git.listFiles(source, 'main'), ['a.txt']);
  await assert.rejects(git.readFile(source, 'link.xml'), /not a regular file/);
  assert.equal((await git.readFile(source, 'a.txt')).toString(), 'one\n');
});

test('a FIFO in the clone is refused and does not hang the step', { skip: windows, timeout: 20_000 }, async (t) => {
  const repo = await makeRepo(t);
  const source = join(repo.markers, '..', 'source');
  const git = createSourceGit();
  await git.sync(repoRef(repo.remote), source);
  await rm(join(source, 'a.txt'));
  const made = await exec('mkfifo', [join(source, 'a.txt')], { env: { PATH: process.env.PATH ?? '' } });
  assert.equal(made.exitCode, 0);
  await assert.rejects(git.readFile(source, 'a.txt'), /not a regular file/);
  await mkdir(join(source, 'dir'));
  await assert.rejects(git.readFile(source, 'dir'), /not a regular file/);
});
