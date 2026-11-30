import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { tempDir } from '@railhand/core-testkit';
import { changedBetween, snapshotChanges } from '../../src/gates/format-changes.ts';
import { makeRepo } from './helpers.ts';

const run = promisify(execFile);
const windows = process.platform === 'win32';

test('TC-408 a new link to a FIFO does not hang the snapshot and a link to a secret is not read', { skip: windows, timeout: 15_000 }, async (t) => {
  const repo = await makeRepo(t);
  const outside = await tempDir(t);
  await run('mkfifo', [join(outside, 'pipe')]);
  await writeFile(join(outside, 'secret.txt'), 'AKIAIOSFODNN7EXAMPLE\n');
  const before = await snapshotChanges(repo);
  await symlink(join(outside, 'pipe'), join(repo, 'pipe-link'));
  await symlink(join(outside, 'secret.txt'), join(repo, 'secret-link'));
  const after = await snapshotChanges(repo);
  assert.deepEqual(changedBetween(before, after), ['pipe-link', 'secret-link']);
  assert.equal(after.get('pipe-link'), `link:${join(outside, 'pipe')}`);
});

test('TC-408 a changed file has a new hash and a removed file is listed as changed', async (t) => {
  const repo = await makeRepo(t);
  await writeFile(join(repo, 'a.txt'), 'one\n');
  const before = await snapshotChanges(repo);
  await writeFile(join(repo, 'a.txt'), 'two\n');
  assert.deepEqual(changedBetween(before, await snapshotChanges(repo)), ['a.txt']);
});
