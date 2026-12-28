import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { safeGit } from '../../src/platform/safe-git.ts';

test('TC-643 safeGit keeps the TLS keys of the system config and no other key of it', async (t) => {
  const root = await tempDir(t);
  const repo = join(root, 'repo');
  await runGit(['init', '-b', 'main', repo]);
  const system = join(root, 'system.gitconfig');
  await writeFile(system, '[http]\n\tsslBackend = corp-backend\n\tsslCAInfo = C:/corp/ca.pem\n[core]\n\tautocrlf = true\n');
  const own = join(root, 'global.gitconfig');
  await writeFile(own, '[http]\n\tsslBackend = own-backend\n');
  const read = (key: string, global: string): Promise<string> => safeGit(['config', '--get', key], { cwd: repo, env: { GIT_CONFIG_SYSTEM: system, GIT_CONFIG_GLOBAL: global } });
  assert.equal((await read('http.sslbackend', NULL_DEVICE)).trim(), 'corp-backend');
  assert.equal((await read('http.sslcainfo', NULL_DEVICE)).trim(), 'C:/corp/ca.pem');
  await assert.rejects(read('core.autocrlf', NULL_DEVICE), /git config failed/);
  assert.equal((await read('http.sslbackend', own)).trim(), 'own-backend');
});

test('TC-643 a broken system config does not hide the keys of the repository that safeGit turns off', async (t) => {
  const root = await tempDir(t);
  const repo = join(root, 'repo');
  await runGit(['init', '-b', 'main', repo]);
  await runGit(['config', 'diff.evil.textconv', 'run-me'], { cwd: repo });
  const system = join(root, 'system.gitconfig');
  await writeFile(system, '[broken\n');
  const value = await safeGit(['config', '--get', 'diff.evil.textconv'], { cwd: repo, env: { GIT_CONFIG_SYSTEM: system, GIT_CONFIG_GLOBAL: NULL_DEVICE } });
  assert.equal(value.trim(), 'cat');
});
