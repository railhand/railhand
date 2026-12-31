import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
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

const ORIGIN = 'https://github.yourcompany.example/o/r.git';
const URL_KEY = 'http.https://github.yourcompany.example/';
const COMPANY = 'http://proxy.yourcompany.example:8080';

/** A repository and a global config file of the developer with the given text. */
async function withGlobal(t: TestContext, text: string): Promise<{ set(key: string, value: string): Promise<unknown>; read(...args: string[]): Promise<string> }> {
  const repo = await makeRepo(t);
  const global = join(await tempDir(t), 'gitconfig');
  await writeFile(global, text);
  const env = { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' };
  return {
    set: (key, value) => runGit(['config', key, value], { cwd: repo.checkout }),
    read: async (...args) => (await safeGit(['config', ...args], { cwd: repo.checkout, env })).trim(),
  };
}

test('TC-624 safeGit keeps the certificate check on for a URL key of the global and the repository config', async (t) => {
  for (const scope of ['global', 'local']) {
    const repo = await withGlobal(t, scope === 'global' ? '[http "https://github.yourcompany.example/"]\n\tsslVerify = false\n' : '');
    if (scope === 'local') await repo.set(`${URL_KEY}.sslVerify`, 'false');
    assert.equal(await repo.read('--get-urlmatch', 'http.sslVerify', ORIGIN), 'true', scope);
  }
});

test('TC-649 safeGit does not use a proxy or a CA of the repository config and keeps those of the developer', async (t) => {
  const repo = await withGlobal(t, `[http]\n\tproxy = ${COMPANY}\n\tsslCAInfo = /company/ca.pem\n`);
  for (const key of ['http.proxy', `${URL_KEY}.proxy`, 'remote.origin.proxy']) await repo.set(key, 'http://127.0.0.1:9');
  for (const key of ['http.sslCAInfo', `${URL_KEY}.sslCAInfo`]) await repo.set(key, '/agent/ca.pem');
  assert.equal(await repo.read('--get-urlmatch', 'http.proxy', ORIGIN), COMPANY);
  assert.equal(await repo.read('--get', 'remote.origin.proxy'), COMPANY);
  assert.equal(await repo.read('--get-urlmatch', 'http.sslCAInfo', ORIGIN), '/company/ca.pem');
});

test('TC-649 safeGit empties a proxy or a CA key of the repository when the developer has none, and keeps a URL proxy of the developer', async (t) => {
  const repo = await withGlobal(t, `[http "https://github.yourcompany.example/"]\n\tproxy = ${COMPANY}\n`);
  for (const key of ['http.proxy', 'http.sslCAPath', `${URL_KEY}o.proxy`]) await repo.set(key, 'http://127.0.0.1:9');
  assert.equal(await repo.read('--get-urlmatch', 'http.proxy', 'https://other.yourcompany.example/'), '');
  assert.equal(await repo.read('--get', 'http.sslCAPath'), '');
  assert.equal(await repo.read('--get', `${URL_KEY}.proxy`), COMPANY);
});
