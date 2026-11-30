import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { safeGit } from '../../src/platform/safe-git.ts';
import { makeRepo } from './evil-checkout.ts';

test('TC-624 safeGit keeps the certificate check on, also when the global config of the developer turns it off', async (t) => {
  const repo = await makeRepo(t);
  const home = await tempDir(t);
  const global = join(home, 'gitconfig');
  await writeFile(global, '[http]\n\tsslVerify = false\n');
  const env = { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' };
  const effective = await safeGit(['config', '--get', 'http.sslVerify'], { cwd: repo.checkout, env });
  assert.equal(effective.trim(), 'true');
});
