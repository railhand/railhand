import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOrchError } from '@railhand/core-api';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runGit } from '../../src/platform/git.ts';
import { safeGit, neutralizeKeys } from '../../src/platform/safe-git.ts';
import { changedNames, commitAll, conflictedFiles, continueRebase, diffText, fetchOrigin, headSha, incomingCommits, pushBranch, startRebase } from '../../src/actions/git.ts';
import type { GitContext, PushTarget } from '../../src/actions/git.ts';
import { CLEAN_GIT_ENV, HOOKS, makeEvil, makeRepo, ran } from './evil-checkout.ts';
import type { EvilRepo } from './evil-checkout.ts';

const windows = process.platform === 'win32';
const TOKEN = { ...CLEAN_GIT_ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraheader', GIT_CONFIG_VALUE_0: 'Authorization: Basic c2VjcmV0' };
const USER = { name: 'Orch', email: 'orch@yourcompany.example' };

const context = (cwd: string): GitContext => ({ cwd, env: TOKEN, user: USER });
const targetOf = (repo: EvilRepo): PushTarget => ({ url: repo.remote, repositoryDir: join(repo.markers, '..', 'push.git') });

test('control: the plain git call runs the hooks and the config of an evil checkout', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  await makeEvil(repo);
  await writeFile(join(repo.checkout, 'a.txt'), 'two\n');
  await runGit(['add', '--all'], { cwd: repo.checkout, env: TOKEN });
  await runGit(['-c', 'user.name=T', '-c', 'user.email=t@yourcompany.example', 'commit', '--message', 'x'], { cwd: repo.checkout, env: TOKEN });
  const found = await ran(repo);
  assert.ok(found.includes('hook-pre-commit'), found.join(','));
  assert.ok(found.includes('filter-clean'), found.join(','));
});

test('commitAll and pushBranch do not run hooks, filters or config commands in an agent checkout', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  await makeEvil(repo);
  await writeFile(join(repo.checkout, 'a.txt'), 'two\n');
  await writeFile(join(repo.checkout, 'b.p'), 'new\n');
  const git = context(repo.checkout);
  assert.equal(await commitAll(git, 'agent work', 'unit-1'), true);
  await pushBranch(git, targetOf(repo), 'main', false);
  assert.equal(await commitAll(git, 'again', 'unit-1'), false);
  assert.equal((await runGit(['rev-parse', 'main'], { cwd: repo.remote, env: CLEAN_GIT_ENV })).trim(), await headSha(git));
  assert.deepEqual(await ran(repo), []);
});

test('fetch, diff, rebase and the other calls of the executor do not run repository code', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  const git = context(repo.checkout);
  await runGit(['checkout', '-b', 'part'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await makeEvil(repo);
  await writeFile(join(repo.checkout, 'a.txt'), 'part\n');
  await commitAll(git, 'part work', 'unit-2');
  await fetchOrigin(git);
  assert.match(await diffText(git, 'origin/main'), /\+part/);
  assert.deepEqual(await changedNames(git, 'origin/main'), ['.gitattributes', 'a.txt']);
  assert.equal(await incomingCommits(git, 'origin/main'), '');
  assert.deepEqual(await conflictedFiles(git), []);
  assert.deepEqual(await startRebase(git, 'origin/main'), []);
  assert.deepEqual(await continueRebase(git).catch(() => []), []);
  assert.deepEqual(await ran(repo), []);
});

test('a conflicted rebase does not run the merge driver of the checkout', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  const git = context(repo.checkout);
  await runGit(['checkout', '-b', 'part'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await writeFile(join(repo.checkout, 'a.txt'), 'part\n');
  await commitAll(git, 'part work', 'unit-3');
  await runGit(['checkout', 'main'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await writeFile(join(repo.checkout, 'a.txt'), 'main\n');
  await commitAll(git, 'main work', 'unit-4');
  await runGit(['checkout', 'part'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await makeEvil(repo);
  const files = await startRebase(git, 'main');
  assert.deepEqual(files, ['a.txt']);
  assert.deepEqual(await ran(repo), []);
});

test('safeGit keeps the error text of the subcommand and the auth variables of the caller', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  await assert.rejects(safeGit(['checkout', 'no-such-branch'], { cwd: repo.checkout, env: CLEAN_GIT_ENV }), /^OrchError: git checkout failed|git checkout failed/);
  const header = await safeGit(['config', '--get', 'http.extraheader'], { cwd: repo.checkout, env: TOKEN });
  assert.match(header, /Authorization/);
});

test('the caller cannot weaken the safe environment', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  await makeEvil(repo);
  await writeFile(join(repo.checkout, 'a.txt'), 'two\n');
  const env = { ...TOKEN, GIT_CONFIG_NOSYSTEM: '0' };
  await safeGit(['add', '--all'], { cwd: repo.checkout, env });
  await safeGit(['status', '--porcelain'], { cwd: repo.checkout, env });
  assert.deepEqual(await ran(repo), []);
});

test('neutralizeKeys covers filters, drivers, helpers, programs and remote commands', () => {
  const args = neutralizeKeys([
    'filter.lfs.clean', 'filter.lfs.process', 'diff.docx.textconv', 'diff.docx.command', 'merge.m.driver', 'credential.https://x.example.helper',
    'pager.log', 'gpg.program', 'gpg.ssh.program', 'trailer.t.cmd', 'core.alternateRefsCommand', 'user.name',
  ]);
  const text = args.join(' ');
  assert.match(text, /-c filter\.lfs\.clean=/);
  assert.match(text, /-c filter\.lfs\.required=false/);
  assert.match(text, /-c diff\.docx\.textconv=cat/);
  assert.match(text, /-c merge\.m\.driver=/);
  assert.match(text, /-c credential\.https:\/\/x\.example\.helper=/);
  assert.match(text, /-c pager\.log=false/);
  assert.match(text, /-c gpg\.program=gpg/);
  assert.match(text, /-c gpg\.ssh\.program=ssh-keygen/);
  assert.doesNotMatch(text, /user\.name/);
  assert.ok(HOOKS.length > 5);
});

/** Hooks from config exist since git 2.54. */
async function hasConfigHooks(): Promise<boolean> {
  const [major = 0, minor = 0] = (/\d+\.\d+/.exec(await runGit(['--version']))?.[0] ?? '').split('.').map(Number);
  return major > 2 || (major === 2 && minor >= 54);
}

/** A hook from config that writes a marker file. Git runs it with `sh`, also on Windows, so the path has `/`. */
async function setConfigHook(repo: EvilRepo, file: string[], name: string, event: string): Promise<void> {
  const marker = join(repo.markers, name).replaceAll('\\', '/');
  await runGit(['config', ...file, `hook.${name}.command`, `touch '${marker}'; true`], { cwd: repo.checkout });
  await runGit(['config', ...file, `hook.${name}.event`, event], { cwd: repo.checkout });
}

test('TC-649 safeGit turns off each hook from config, also one of the global config', async (t) => {
  const repo = await makeRepo(t);
  const global = join(repo.markers, '..', 'gitconfig');
  await setConfigHook(repo, [], 'we ird.Local', 'pre-push');
  await setConfigHook(repo, ['--file', global], 'from-global', 'pre-commit');
  const env = { ...CLEAN_GIT_ENV, GIT_CONFIG_GLOBAL: global };
  for (const name of ['we ird.Local', 'from-global']) {
    assert.equal((await safeGit(['config', '--get', `hook.${name}.enabled`], { cwd: repo.checkout, env })).trim(), 'false', name);
  }
});

test('TC-649 commitAll and pushBranch do not run hooks from config', async (t) => {
  if (!(await hasConfigHooks())) {
    t.skip('git before 2.54 has no hooks from config');
    return;
  }
  const repo = await makeRepo(t);
  for (const event of ['pre-commit', 'pre-push', 'post-index-change', 'reference-transaction']) await setConfigHook(repo, [], `on-${event}`, event);
  await writeFile(join(repo.checkout, 'a.txt'), 'two\n');
  const git = context(repo.checkout);
  assert.equal(await commitAll(git, 'agent work', 'unit-5'), true);
  await pushBranch(git, targetOf(repo), 'main', false);
  assert.deepEqual(await ran(repo), []);
});

test('TC-649 the auto maintenance of git does not run the recentObjectsHook of the checkout', async (t) => {
  const repo = await makeRepo(t);
  // Loose objects that nothing uses, so the maintenance after a commit has work to do and asks the hook.
  const many = join(repo.markers, '..', 'objects');
  await mkdir(many);
  const names = Array.from({ length: 1500 }, (_, index) => String(index));
  for (const name of names) await writeFile(join(many, name), `loose ${name}`);
  await runGit(['hash-object', '-w', ...names.map((name) => `../objects/${name}`)], { cwd: repo.checkout });
  const marker = join(repo.markers, 'recent-objects').replaceAll('\\', '/');
  const config: [string, string][] = [
    ['maintenance.strategy', 'gc'], ['gc.auto', '1'], ['gc.autoDetach', 'false'], ['maintenance.autoDetach', 'false'],
    ['gc.pruneExpire', '1.second.ago'], ['gc.recentObjectsHook', `touch '${marker}'`],
  ];
  for (const [key, value] of config) await runGit(['config', key, value], { cwd: repo.checkout });
  await delay(2000);
  await writeFile(join(repo.checkout, 'a.txt'), 'two\n');
  await commitAll(context(repo.checkout), 'agent work', 'unit-6');
  assert.deepEqual(await ran(repo), []);
});

test('TC-649 a partial clone does not run the upload-pack program of its config to get a missing object', async (t) => {
  const repo = await makeRepo(t);
  const marker = join(repo.markers, 'lazy').replaceAll('\\', '/');
  const config: [string, string][] = [
    ['core.repositoryformatversion', '1'],
    ['extensions.partialclone', 'p'],
    ['remote.p.url', join(repo.markers, '..', 'nowhere').replaceAll('\\', '/')],
    ['remote.p.promisor', 'true'],
    ['remote.p.uploadpack', `touch '${marker}'; false`],
  ];
  for (const [key, value] of config) await runGit(['config', key, value], { cwd: repo.checkout });
  const tree = (await runGit(['rev-parse', 'HEAD^{tree}'], { cwd: repo.checkout })).trim();
  await rm(join(repo.checkout, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });

  const call = safeGit(['status', '--porcelain'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await assert.rejects(call, (error: unknown) => isOrchError(error) && error.kind === 'permanent' && error.message.includes('remote.p.uploadpack'));
  assert.deepEqual(await ran(repo), []);

  // Control: plain git gets the missing object with the program of the config, also when a `-c` value names another one.
  await assert.rejects(runGit(['-c', 'remote.p.uploadpack=git-upload-pack', 'status', '--porcelain'], { cwd: repo.checkout, env: CLEAN_GIT_ENV }));
  assert.deepEqual(await ran(repo), ['lazy']);
});
