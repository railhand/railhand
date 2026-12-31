import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { collectDiff } from '../../src/gates/diff.ts';
import { makeRepo } from './evil-checkout.ts';

test('TC-649 a git replace ref of the checkout does not hide a file from the diff of the gates', async (t) => {
  const repo = await makeRepo(t);
  const git = async (...args: string[]): Promise<string> => (await runGit(args, { cwd: repo.checkout })).trim();
  await writeFile(join(repo.checkout, 'hidden.env'), 'do not publish\n');
  await git('add', '.');
  await git('commit', '-m', 'work');
  // A base commit that pretends to have the new file already. `git push` ignores it and sends the real commits.
  const fakeBase = await git('commit-tree', 'HEAD^{tree}', '-m', 'fake base');
  await git('replace', await git('rev-parse', 'origin/main'), fakeBase);
  const diff = await collectDiff(repo.checkout, 'origin/main');
  assert.deepEqual(diff.files.map((file) => file.path), ['hidden.env']);
});
