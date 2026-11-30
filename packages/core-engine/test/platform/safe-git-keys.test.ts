import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { neutralizeKeys, safeGit } from '../../src/platform/safe-git.ts';
import { makeRepo } from '../gates/helpers.ts';

const windows = process.platform === 'win32';

test('TC-618 a config key that cannot be given to git with -c stops safeGit and does not run its command', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  const marker = join(repo, 'filter-ran.txt');
  await appendFile(join(repo, '.git', 'config'), `[filter "a=b"]\n\tclean = touch ${marker}\n`);
  await writeFile(join(repo, '.gitattributes'), '* filter=a=b\n');
  await writeFile(join(repo, 'new.txt'), 'x\n');
  await assert.rejects(safeGit(['add', '-A'], { cwd: repo }), /cannot be neutralized/);
  assert.equal(await stat(marker).then(() => true, () => false), false);
  await runGit(['status', '--short'], { cwd: repo });
});

test('TC-618 neutralizeKeys refuses a dangerous key with an equals sign and accepts the normal ones', () => {
  assert.throws(() => neutralizeKeys(['filter.a=b.clean']), /cannot be neutralized/);
  assert.throws(() => neutralizeKeys(['diff.x=y.textconv']), /cannot be neutralized/);
  assert.deepEqual(neutralizeKeys(['core.bare', 'user.name']), []);
  assert.deepEqual(neutralizeKeys(['filter.lfs.clean']), ['-c', 'filter.lfs.clean=', '-c', 'filter.lfs.required=false']);
});
