import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { runGates } from '../../src/gates/runner.ts';
import type { GateProfile, GateResult } from '../../src/gates/types.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** A repository with the submodule `mod`, which tracks `d/a.txt`. The `.git` of `mod` is a file. */
async function repoWithSubmodule(t: TestContext): Promise<string> {
  const library = await makeRepo(t, { 'd/a.txt': 'a\n' });
  const repo = await makeRepo(t);
  await runGit(['-c', 'protocol.file.allow=always', 'submodule', 'add', library, 'mod'], { cwd: repo });
  await runGit(['commit', '-m', 'submodule'], { cwd: repo });
  return repo;
}

async function gate3(t: TestContext, repo: string, profile: Omit<GateProfile, 'commands'>): Promise<{ result: GateResult; ran: number }> {
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'x' }, ...profile } });
  const result = at(await runGates(input, gateDeps({ exec: exec.fn })), 0);
  return { result, ran: exec.calls.length };
}

async function assertRefused(t: TestContext, repo: string, profile: Omit<GateProfile, 'commands'>): Promise<void> {
  const { result, ran } = await gate3(t, repo, profile);
  assert.deepEqual([result.status, result.errorKind, ran], ['ERROR', 'permanent', 0], JSON.stringify(profile));
}

test('TC-409 a profile path inside a submodule is an error and its tracked files are not deleted', async (t) => {
  const repo = await repoWithSubmodule(t);
  const profiles: Omit<GateProfile, 'commands'>[] = [{ testResults: ['mod/d'] }, { coverageReport: 'mod/d/a.txt' }, { testResults: ['mod'] }];
  for (const profile of profiles) {
    await assertRefused(t, repo, profile);
    assert.equal(await exists(join(repo, 'mod/d/a.txt')), true, JSON.stringify(profile));
  }
});

test('TC-409 a profile path in another git repository below the checkout is an error and is not deleted', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'vendor/lib/out/a.xml': '<old/>' });
  await runGit(['init', '-b', 'main'], { cwd: join(repo, 'vendor/lib') });
  for (const path of ['vendor/lib', 'vendor/lib/out', 'vendor/lib/out/a.xml']) {
    await assertRefused(t, repo, { testResults: [path] });
    assert.equal(await exists(join(repo, 'vendor/lib/out/a.xml')), true, path);
  }
});

test('TC-409 a link into a submodule is refused, and a link as the path loses only the link', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await repoWithSubmodule(t);
  await symlink('mod', join(repo, 'to-mod'));
  await assertRefused(t, repo, { testResults: ['to-mod/d'] });
  assert.equal(await exists(join(repo, 'mod/d/a.txt')), true);
  assert.equal((await gate3(t, repo, { testResults: ['to-mod'] })).ran, 1);
  assert.equal(await exists(join(repo, 'to-mod')), false);
  assert.equal(await exists(join(repo, 'mod/d/a.txt')), true);
});
