import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGit } from '@railhand/core-testkit';
import { collectDiff } from '../../src/gates/diff.ts';
import { at, makeRepo, writeFiles } from './helpers.ts';

const BASE = { 'src/Bar.kt': 'class Bar\nline2\n', '.gitattributes': '*.kt -diff\n' };

test('TC-411 the diff reads the same with diff.noprefix and diff.mnemonicPrefix in the git settings of the developer', async (t) => {
  for (const setting of ['diff.noprefix', 'diff.mnemonicPrefix']) {
    const repo = await makeRepo(t, { 'src/Bar.kt': 'class Bar\nline2\n' });
    await runGit(['checkout', '-b', 'feature'], { cwd: repo });
    await runGit(['config', setting, 'true'], { cwd: repo });
    await writeFiles(repo, { 'src/Bar.kt': 'class Bar\nline2\nline3\n' });
    const diff = await collectDiff(repo, 'main');
    assert.equal(at(diff.files, 0).path, 'src/Bar.kt', setting);
    assert.equal(at(diff.files, 0).addedCount, 1, setting);
  }
});

test('TC-411 a .gitattributes rule "-diff" does not hide the added lines of a changed file', async (t) => {
  const repo = await makeRepo(t, BASE);
  await runGit(['checkout', '-b', 'feature'], { cwd: repo });
  await writeFiles(repo, { 'src/Bar.kt': 'class Bar\nline2\nline3\n' });
  const diff = await collectDiff(repo, 'main');
  const file = at(diff.files, 0);
  assert.equal(file.binary, false);
  assert.deepEqual(file.added.map((line) => line.text), ['line3']);
});
