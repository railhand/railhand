import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isOrchError } from '@railhand/core-api';
import { runGit } from '@railhand/core-testkit';
import { commitAll } from '../../src/actions/git.ts';
import { safeGit } from '../../src/platform/safe-git.ts';
import { CLEAN_GIT_ENV, makeRepo, ran } from './evil-checkout.ts';
import type { EvilRepo } from './evil-checkout.ts';

/** A new repository with one commit in `dir`. */
async function makeNested(dir: string): Promise<void> {
  await runGit(['init', '-b', 'main', dir]);
  await writeFile(join(dir, 'f.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: dir });
  await runGit(['commit', '-m', 'nested'], { cwd: dir });
}

/** A shell command that writes a marker file. Git runs it with `sh`, also on Windows, so the path has `/`. */
function markerCommand(repo: EvilRepo, name: string): string {
  return `touch '${join(repo.markers, name).replaceAll('\\', '/')}'`;
}

/** Gives `dir` a clean filter for all files of `worktree` that writes a marker file. */
async function arm(repo: EvilRepo, dir: string, worktree = dir): Promise<void> {
  await runGit(['config', 'filter.x.clean', `${markerCommand(repo, 'filter')}; cat`], { cwd: dir });
  await writeFile(join(worktree, '.gitattributes'), '* filter=x\n');
}

/** Another time on a file makes git read it again, so it needs the clean filter. */
async function touch(dir: string): Promise<void> {
  const past = new Date('2020-01-01T00:00:00Z');
  await utimes(join(dir, 'f.txt'), past, past);
}

/** A repository with an armed nested repository `sub` that is in the index, as `git add` leaves it. */
async function armedGitlink(t: TestContext): Promise<{ repo: EvilRepo; sub: string }> {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await arm(repo, sub);
  await touch(sub);
  return { repo, sub };
}

/** Adds a real submodule `sub` that has its own submodule `inner`, both checked out, and commits it. */
async function addSubmodules(repo: EvilRepo): Promise<string> {
  const allow = ['-c', 'protocol.file.allow=always'];
  const inner = join(repo.markers, '..', 'inner');
  const lib = join(repo.markers, '..', 'lib');
  await makeNested(inner);
  await makeNested(lib);
  await runGit([...allow, 'submodule', 'add', inner.replaceAll('\\', '/'), 'inner'], { cwd: lib });
  await runGit(['commit', '-m', 'inner'], { cwd: lib });
  await runGit([...allow, 'submodule', 'add', lib.replaceAll('\\', '/'), 'sub'], { cwd: repo.checkout });
  await runGit([...allow, 'submodule', 'update', '--init', '--recursive'], { cwd: repo.checkout });
  await runGit(['commit', '-m', 'submodule'], { cwd: repo.checkout });
  return join(repo.checkout, 'sub');
}

function refused(problem: RegExp): (error: unknown) => boolean {
  return (error) => {
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'permanent');
    assert.match(error.message, /The nested repository /);
    assert.match(error.message, problem);
    return true;
  };
}

const status = (repo: EvilRepo): Promise<string> => safeGit(['status', '--porcelain'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });

test('control: a plain git status runs the filter of a nested repository', async (t) => {
  const { repo } = await armedGitlink(t);
  await runGit(['status', '--porcelain'], { cwd: repo.checkout });
  assert.deepEqual(await ran(repo), ['filter']);
});

test('TC-650 safeGit runs no command that looks into a nested repository with a program in its config', async (t) => {
  const { repo, sub } = await armedGitlink(t);
  for (const args of [['status', '--porcelain'], ['diff', 'HEAD'], ['add', '--all'], ['checkout', 'main'], ['reset']]) {
    await touch(sub);
    await assert.rejects(safeGit(args, { cwd: repo.checkout, env: CLEAN_GIT_ENV }), refused(/sub" has the git setting "filter\.x\.clean"/));
  }
  await safeGit(['log', '-n', '1'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 a status from a folder of the checkout also checks the nested repositories', async (t) => {
  const { repo } = await armedGitlink(t);
  const folder = join(repo.checkout, 'folder');
  await mkdir(folder);
  await assert.rejects(safeGit(['status', '--porcelain'], { cwd: folder, env: CLEAN_GIT_ENV }), refused(/filter\.x\.clean/));
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 commitAll does not commit a new nested repository with a program in its config', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  await arm(repo, sub);
  await touch(sub);
  const head = await runGit(['rev-parse', 'HEAD'], { cwd: repo.checkout });
  const git = { cwd: repo.checkout, env: CLEAN_GIT_ENV, user: { name: 'Orch', email: 'orch@yourcompany.example' } };
  await assert.rejects(commitAll(git, 'agent work', 'unit-1'), refused(/filter\.x\.clean/));
  await assert.rejects(status(repo), refused(/filter\.x\.clean/));
  assert.equal(await runGit(['rev-parse', 'HEAD'], { cwd: repo.checkout }), head);
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 a submodule whose .git file points to another repository with a program is refused', async (t) => {
  const repo = await makeRepo(t);
  const sub = await addSubmodules(repo);
  const other = join(repo.markers, '..', 'other');
  await makeNested(other);
  await arm(repo, other, sub);
  // The file is removed first, because Windows does not overwrite a hidden file.
  await rm(join(sub, '.git'));
  await writeFile(join(sub, '.git'), `gitdir: ${join(other, '.git').replaceAll('\\', '/')}\n`);
  await touch(sub);
  await assert.rejects(status(repo), refused(/filter\.x\.clean/));
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 a nested repository inside a harmless nested repository is checked too', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  const deep = join(sub, 'deep');
  await makeNested(sub);
  await makeNested(deep);
  await runGit(['add', 'deep'], { cwd: sub });
  await runGit(['commit', '-m', 'deep'], { cwd: sub });
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await arm(repo, deep);
  await touch(deep);
  await assert.rejects(status(repo), refused(/deep" has the git setting "filter\.x\.clean"/));
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 hooks, drivers and remote programs in the config of a nested repository are refused', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  for (const key of ['hook.h.command', 'remote.origin.uploadpack', 'diff.d.textconv']) {
    await runGit(['config', key, `${markerCommand(repo, 'key')}; true`], { cwd: sub });
    await assert.rejects(status(repo), refused(new RegExp(key.replaceAll('.', '\\.'))));
    await runGit(['config', '--unset', key], { cwd: sub });
  }
  await status(repo);
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 the -c values of safeGit also stop the hooks and the fsmonitor of a nested repository', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  const hooks = join(sub, '.git', 'hooks');
  await mkdir(hooks, { recursive: true });
  await writeFile(join(hooks, 'post-index-change'), `#!/bin/sh\n${markerCommand(repo, 'hook')}\n`, { mode: 0o755 });
  await runGit(['config', 'core.fsmonitor', `${markerCommand(repo, 'fsmonitor')}; echo`], { cwd: sub });
  await touch(sub);
  await status(repo);
  assert.deepEqual(await ran(repo), []);
  await touch(sub);
  await runGit(['status', '--porcelain'], { cwd: repo.checkout });
  assert.ok((await ran(repo)).includes('fsmonitor'));
});

/** A repository in `<folder>/<name>` with an armed filter, outside of the checkout. */
async function armedElsewhere(repo: EvilRepo, name: string): Promise<string> {
  const elsewhere = join(repo.markers, '..', 'elsewhere');
  const nested = join(elsewhere, name);
  await makeNested(nested);
  await arm(repo, nested);
  await touch(nested);
  return elsewhere.replaceAll('\\', '/');
}

test('TC-650 the nested repositories of a nested repository are checked in the work tree that git uses', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  const head = (await runGit(['rev-parse', 'HEAD'], { cwd: sub })).trim();
  await runGit(['update-index', '--add', '--cacheinfo', `160000,${head},deep`], { cwd: sub });
  await runGit(['commit', '-m', 'deep'], { cwd: sub });
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await runGit(['config', 'core.worktree', await armedElsewhere(repo, 'deep')], { cwd: sub });
  await assert.rejects(status(repo), refused(/deep" has the git setting "filter\.x\.clean"/));
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 a work tree of the checkout in another folder does not hide its nested repositories', async (t) => {
  const repo = await makeRepo(t);
  await makeNested(join(repo.checkout, 'sub'));
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await runGit(['config', 'core.worktree', await armedElsewhere(repo, 'sub')], { cwd: repo.checkout });
  await assert.rejects(status(repo), refused(/filter\.x\.clean/));
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 a link that leads from a nested repository back to it is refused', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  const head = (await runGit(['rev-parse', 'HEAD'], { cwd: sub })).trim();
  await runGit(['update-index', '--add', '--cacheinfo', `160000,${head},loop`], { cwd: sub });
  await runGit(['commit', '-m', 'loop'], { cwd: sub });
  await symlink(sub, join(sub, 'loop'), 'junction');
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await assert.rejects(status(repo), refused(/reached a second time/));
});

test('TC-650 a nested repository with a name that cannot be read is refused', async (t) => {
  const repo = await makeRepo(t);
  // Bytes that are not UTF-8 become this character. Not every system can make such a name, so the test uses the character.
  const name = 'bad\uFFFD';
  await makeNested(join(repo.checkout, name));
  await runGit(['add', name], { cwd: repo.checkout });
  await assert.rejects(status(repo), refused(/name that cannot be read/));
});

test('TC-650 a checkout that brings a nested repository into the index does not look into it', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  await runGit(['checkout', '-b', 'linked'], { cwd: repo.checkout });
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await runGit(['commit', '-m', 'gitlink'], { cwd: repo.checkout });
  await runGit(['checkout', 'main'], { cwd: repo.checkout });
  await arm(repo, sub);
  await touch(sub);
  await safeGit(['checkout', '--detach', 'linked'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await assert.rejects(status(repo), refused(/filter\.x\.clean/));
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 a diff does not start a second diff inside a nested repository', async (t) => {
  const repo = await makeRepo(t);
  const sub = join(repo.checkout, 'sub');
  await makeNested(sub);
  await runGit(['add', 'sub'], { cwd: repo.checkout });
  await runGit(['commit', '-m', 'gitlink'], { cwd: repo.checkout });
  await writeFile(join(sub, 'f.txt'), 'two\n');
  await runGit(['commit', '-am', 'two'], { cwd: sub });
  await runGit(['config', 'diff.external', `${markerCommand(repo, 'external')}; true`], { cwd: sub });
  await runGit(['config', 'diff.submodule', 'diff'], { cwd: repo.checkout });
  const diff = await safeGit(['diff', 'HEAD'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  assert.match(diff, /^\+Subproject commit /m);
  assert.deepEqual(await ran(repo), []);
});

test('TC-650 safeGit works with real submodules, also with one inside another and one that is not checked out', async (t) => {
  const repo = await makeRepo(t);
  const sub = await addSubmodules(repo);
  assert.equal(await status(repo), '');
  await writeFile(join(sub, 'inner', 'f.txt'), 'two\n');
  assert.equal(await status(repo), ' M sub\n');
  await safeGit(['add', '--all'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  assert.match(await safeGit(['diff', 'HEAD'], { cwd: repo.checkout, env: CLEAN_GIT_ENV }), /Subproject commit \w+-dirty/);
  const clone = join(repo.markers, '..', 'clone');
  await safeGit(['clone', '--', repo.checkout, clone], { env: CLEAN_GIT_ENV });
  assert.equal(await safeGit(['status', '--porcelain'], { cwd: clone, env: CLEAN_GIT_ENV }), '');
});

test('TC-650 a nested repository in an ignored folder is not looked at', async (t) => {
  const repo = await makeRepo(t);
  const pkg = join(repo.checkout, 'node_modules', 'pkg');
  await writeFile(join(repo.checkout, '.gitignore'), 'node_modules/\n');
  await mkdir(join(repo.checkout, 'node_modules'));
  await makeNested(pkg);
  await arm(repo, pkg);
  await touch(pkg);
  assert.equal(await status(repo), '?? .gitignore\n');
  await safeGit(['add', '--all'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  assert.deepEqual(await ran(repo), []);
});
