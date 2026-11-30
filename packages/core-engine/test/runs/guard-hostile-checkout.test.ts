import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeGit } from '../../src/platform/safe-git.ts';
import { checkReadOnly, snapshotRun } from '../../src/runs/guard.ts';
import { CLEAN_GIT_ENV, makeEvil, makeRepo, ran } from '../actions/evil-checkout.ts';

const windows = process.platform === 'win32';

test('the read-only guard runs no hook, filter or fsmonitor of a checkout that an agent wrote', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  await makeEvil(repo);
  const identity = ['-c', 'user.name=T', '-c', 'user.email=t@yourcompany.example'];
  await safeGit([...identity, 'add', '.gitattributes'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  await safeGit([...identity, 'commit', '-m', 'attributes'], { cwd: repo.checkout, env: CLEAN_GIT_ENV });
  const runDir = join(repo.markers, '..', 'run');
  await mkdir(runDir, { recursive: true });
  const snapshot = await snapshotRun(runDir, repo.checkout);
  await writeFile(join(repo.checkout, 'a.txt'), 'changed by a read-only agent\n');
  await writeFile(join(repo.checkout, 'new.txt'), 'new\n');
  const report = await checkReadOnly(snapshot, runDir, repo.checkout);
  assert.equal(report.ok, false);
  assert.ok(report.violations.some((line) => line.includes('a.txt')));
  assert.deepEqual(await ran(repo), []);
});
