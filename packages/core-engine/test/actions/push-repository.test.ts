import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { commitAll, isStalePush, pushBranch } from '../../src/actions/git.ts';
import type { GitContext, PushTarget } from '../../src/actions/git.ts';
import { runGit } from '../../src/platform/git.ts';
import { CLEAN_GIT_ENV, makeEvil, makeRepo, ran } from './evil-checkout.ts';
import type { EvilRepo } from './evil-checkout.ts';

const USER = { name: 'Orch', email: 'orch@yourcompany.example' };
const TOKEN = { ...CLEAN_GIT_ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: 'Authorization: Basic c2VjcmV0' };

const context = (repo: EvilRepo): GitContext => ({ cwd: repo.checkout, env: TOKEN, user: USER });
const targetOf = (repo: EvilRepo): PushTarget => ({ url: repo.remote, repositoryDir: join(repo.markers, '..', 'push', 'TASK-0001-01.git') });
const git = async (cwd: string, ...args: string[]): Promise<string> => (await runGit(args, { cwd, env: CLEAN_GIT_ENV })).trim();
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function commit(repo: EvilRepo, text: string, unit: string): Promise<string> {
  await writeFile(join(repo.checkout, 'a.txt'), `${text}\n`);
  await commitAll(context(repo), text, unit);
  return git(repo.checkout, 'rev-parse', 'HEAD');
}

test('TC-660 a push goes from a repository of the engine and uses no config and no hook of the checkout', async (t) => {
  const repo = await makeRepo(t);
  const evil = join(repo.markers, '..', 'evil.git');
  await runGit(['init', '--bare', '-b', 'main', evil]);
  // The hooks and programs of the checkout are shell scripts with paths of macOS and Linux.
  if (process.platform !== 'win32') await makeEvil(repo);
  // Each of these would send the push, and the header with the token, to the server of the agent.
  await git(repo.checkout, 'config', 'remote.origin.pushurl', evil);
  await git(repo.checkout, 'config', `url.${evil}.pushInsteadOf`, repo.remote);
  await git(repo.checkout, 'config', `url.${evil}.insteadOf`, repo.remote);
  const sha = await commit(repo, 'two', 'unit-1');
  const target = targetOf(repo);

  await pushBranch(context(repo), target, 'main', false);

  assert.equal(await git(repo.remote, 'rev-parse', 'main'), sha);
  assert.equal(await git(evil, 'for-each-ref'), '');
  assert.deepEqual(await ran(repo), []);
  assert.equal(await exists(target.repositoryDir), false, 'the repository of the push is removed');
  assert.equal(await git(repo.checkout, 'rev-parse', 'refs/remotes/origin/main'), sha);
  assert.equal(await git(repo.checkout, 'config', 'branch.main.remote'), 'origin');
  assert.equal(await git(repo.checkout, 'config', 'branch.main.merge'), 'refs/heads/main');
});

test('TC-661 a push from the repository of the engine keeps the lease and finds a stale branch', async (t) => {
  const repo = await makeRepo(t);
  const target = targetOf(repo);
  const other = join(repo.markers, '..', 'other');
  await runGit(['clone', repo.remote, other]);
  await writeFile(join(other, 'b.txt'), 'other\n');
  await git(other, 'add', '--all');
  await git(other, '-c', 'user.name=Other', '-c', 'user.email=other@yourcompany.example', 'commit', '-m', 'other work');
  await git(other, 'push', 'origin', 'main');
  const theirs = await git(other, 'rev-parse', 'HEAD');
  const before = await git(repo.checkout, 'rev-parse', 'HEAD');
  const sha = await commit(repo, 'mine', 'unit-2');

  await assert.rejects(pushBranch(context(repo), target, 'main', false), isStalePush);
  await assert.rejects(pushBranch(context(repo), target, 'main', true, before), isStalePush);
  assert.equal(await git(repo.remote, 'rev-parse', 'main'), theirs);
  await pushBranch(context(repo), target, 'main', true, theirs);
  assert.equal(await git(repo.remote, 'rev-parse', 'main'), sha);
  assert.equal(await exists(target.repositoryDir), false);
});

test('TC-661 a folder that an earlier push left does not reach the next push', async (t) => {
  const repo = await makeRepo(t);
  const target = targetOf(repo);
  // A kill during a push can leave the folder, and an agent can then write a config there.
  await runGit(['init', '--bare', '-b', 'main', target.repositoryDir]);
  await git(target.repositoryDir, 'config', `url.${join(repo.markers, 'nowhere')}.pushInsteadOf`, repo.remote);
  const sha = await commit(repo, 'three', 'unit-3');
  await pushBranch(context(repo), target, 'main', false);
  assert.equal(await git(repo.remote, 'rev-parse', 'main'), sha);
});
