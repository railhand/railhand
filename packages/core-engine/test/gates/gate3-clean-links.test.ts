import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);
const NO_LINKS = { skip: process.platform === 'win32' };

/** A repository with the committed links `link -> src` and `g -> .git`. */
async function repoWithLinks(t: TestContext): Promise<string> {
  const repo = await makeRepo(t);
  await symlink('src', join(repo, 'link'));
  await symlink('.git', join(repo, 'g'));
  await runGit(['add', '-A'], { cwd: repo });
  await runGit(['commit', '-m', 'links'], { cwd: repo });
  return repo;
}

/** Runs Gate 3 with one test result path. `ran` is the number of commands that started. */
async function run(t: TestContext, repo: string, path: string): Promise<{ status: string; ran: number }> {
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'x' }, testResults: [path] } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  return { status: at(results, 0).status, ran: exec.calls.length };
}

test('TC-409 a profile path through a link never deletes tracked files', NO_LINKS, async (t) => {
  const repo = await repoWithLinks(t);
  assert.deepEqual(await run(t, repo, 'link/A.kt'), { status: 'ERROR', ran: 0 });
  assert.equal(await exists(join(repo, 'src/A.kt')), true);
});

test('TC-409 a profile path through a link never deletes anything in the git folder', NO_LINKS, async (t) => {
  const repo = await repoWithLinks(t);
  for (const path of ['g/objects', 'g/HEAD', 'link/../g/HEAD', 'G/HEAD']) {
    const outcome = await run(t, repo, path);
    assert.equal(await exists(join(repo, '.git/HEAD')), true, path);
    assert.equal(await exists(join(repo, '.git/objects')), true, path);
    // `G` is the link `g` only on a disk that ignores the case of letters.
    if (path !== 'G/HEAD' || outcome.ran === 0) assert.deepEqual(outcome, { status: 'ERROR', ran: 0 }, path);
  }
});

test('TC-409 a profile path with another case of tracked files is an error and nothing is deleted', async (t) => {
  const repo = await makeRepo(t);
  for (const path of ['SRC', 'Src/a.KT']) {
    assert.deepEqual(await run(t, repo, path), { status: 'ERROR', ran: 0 }, path);
    assert.equal(await exists(join(repo, 'src/A.kt')), true, path);
  }
});

test('TC-409 an untracked result folder behind a link is deleted, and a link as the path loses only the link', NO_LINKS, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'out/reports/a.xml': '<old/>', 'keep/b.xml': '<old/>' });
  await symlink('out', join(repo, 'to-out'));
  await symlink('keep', join(repo, 'to-keep'));
  assert.equal((await run(t, repo, 'to-out/reports')).ran, 1);
  assert.equal(await exists(join(repo, 'out/reports')), false);
  assert.equal((await run(t, repo, 'to-keep')).ran, 1);
  assert.equal(await lstat(join(repo, 'to-keep')).then(() => true, () => false), false);
  assert.equal(await exists(join(repo, 'keep/b.xml')), true);
});
