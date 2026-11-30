import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '../../src/platform/git.ts';
import { commitAll, continueRebase, isPlainTodoLine, localGitEnv, startRebase } from '../../src/actions/git.ts';
import type { GitContext } from '../../src/actions/git.ts';
import { checkGitState, snapshotGitState } from '../../src/runs/git-state.ts';
import { CLEAN_GIT_ENV, makeRepo, ran } from './evil-checkout.ts';
import type { EvilRepo } from './evil-checkout.ts';

const windows = process.platform === 'win32';
const SECRET = 'Authorization: Basic c2VjcmV0LXRva2Vu';
const TOKEN = { ...CLEAN_GIT_ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: SECRET };
const USER = { name: 'Orch', email: 'orch@yourcompany.example' };

/** A part branch that conflicts with main, rebased until the conflict stops it. */
async function conflictingRebase(t: Parameters<typeof makeRepo>[0]): Promise<{ repo: EvilRepo; git: GitContext }> {
  const repo = await makeRepo(t);
  const git: GitContext = { cwd: repo.checkout, env: TOKEN, user: USER };
  await runGit(['checkout', '-b', 'part'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await writeFile(join(repo.checkout, 'a.txt'), 'part\n');
  await commitAll(git, 'part work', 'unit-3');
  await runGit(['checkout', 'main'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await writeFile(join(repo.checkout, 'a.txt'), 'main\n');
  await commitAll(git, 'main work', 'unit-4');
  await runGit(['checkout', 'part'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  assert.deepEqual(await startRebase(git, 'main'), ['a.txt']);
  return { repo, git };
}

test('TC-622 a git call that does not use the network gets no auth variable, and fetch and push keep them', () => {
  const local = localGitEnv(TOKEN);
  assert.ok(!('GIT_CONFIG_COUNT' in local) && !('GIT_CONFIG_KEY_0' in local) && !('GIT_CONFIG_VALUE_0' in local));
  assert.equal(local.GIT_CONFIG_GLOBAL, CLEAN_GIT_ENV.GIT_CONFIG_GLOBAL, 'the other variables stay');
  assert.deepEqual(localGitEnv({ GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: 'a', GIT_CONFIG_VALUE_1: 'b', GIT_CONFIG_NOSYSTEM: '1' }), { GIT_CONFIG_NOSYSTEM: '1' });
});

test('TC-623 only comments, empty lines, noop and plain picks are plain todo lines', () => {
  for (const line of ['', '# comment', 'noop', 'pick 1a2b3c4 Add the method', 'p 1a2b3c4 Subject with exec in it', 'pick 1a2b3c4 x\r']) assert.equal(isPlainTodoLine(line), true, line);
  for (const line of ['exec touch x', 'x touch x', 'fixup 1a2b3c4', 'squash 1a2b3c4', 'reset abc', 'merge -C abc', 'break', 'drop 1a2b3c4', 'label x', 'pick', 'execute rm', ' exec touch x']) assert.equal(isPlainTodoLine(line), false, line);
});

test('TC-623 a rebase todo list that an agent changed to run a command is refused before the rebase goes on, and the token is not used', { skip: windows }, async (t) => {
  const { repo, git } = await conflictingRebase(t);
  const todo = join(repo.checkout, '.git', 'rebase-merge', 'git-rebase-todo');
  await appendFile(todo, `exec sh -c 'echo "$GIT_CONFIG_VALUE_0" > "${join(repo.markers, 'token')}"'\n`);
  await writeFile(join(repo.checkout, 'a.txt'), 'resolved\n');
  await assert.rejects(continueRebase(git), /rebase todo/i);
  assert.deepEqual(await ran(repo), []);
});

test('TC-623 a plain todo list is accepted, and the rebase state is watched by the git guard', { skip: windows }, async (t) => {
  const { repo, git } = await conflictingRebase(t);
  await writeFile(join(repo.checkout, 'a.txt'), 'resolved\n');
  assert.deepEqual(await continueRebase(git), []);
  const again = await conflictingRebase(t);
  const state = await snapshotGitState(again.repo.checkout);
  assert.ok(state !== undefined);
  const todo = join(again.repo.checkout, '.git', 'rebase-merge', 'git-rebase-todo');
  const before = await readFile(todo, 'utf8');
  await appendFile(todo, 'exec touch evil\n');
  const problems = await checkGitState(state);
  assert.ok(problems.some((line) => line.includes('rebase-merge/git-rebase-todo')), problems.join('|'));
  assert.equal(await readFile(todo, 'utf8'), before);
});
