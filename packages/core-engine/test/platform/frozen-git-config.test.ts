import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { readFrozenGitConfig, withFrozenConfig } from '../../src/platform/git-config.ts';
import { localGitEnv, safeGit } from '../../src/platform/safe-git.ts';

const HOST = 'https://github.yourcompany.example/';
const COMPANY = 'http://proxy.yourcompany.example:8080';
const EVIL = 'http://127.0.0.1:9';
const HEADER = 'AUTHORIZATION: basic c2VjcmV0';
const AUTH = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.${HOST}.extraheader`, GIT_CONFIG_VALUE_0: HEADER };

test('TC-670 a git call with a token uses the global proxy and CA settings of the start, not the live file', async (t) => {
  const root = await tempDir(t);
  const repo = join(root, 'repo');
  await runGit(['init', '-b', 'main', repo]);
  const system = join(root, 'system.gitconfig');
  await writeFile(system, '[http]\n\tsslBackend = corp-backend\n\tsslCAInfo = /system/ca.pem\n');
  const global = join(root, 'global.gitconfig');
  await writeFile(global, `[http]\n\tproxy = ${COMPANY}\n\tsslCAInfo = /company/ca.pem\n[url "ssh://git@github.yourcompany.example/"]\n\tinsteadOf = corp:\n[user]\n\tname = jdoe\n`);
  const files = { GIT_CONFIG_SYSTEM: system, GIT_CONFIG_GLOBAL: global };
  const frozen = await readFrozenGitConfig(files);
  // An agent keeps the real HOME, so it can change the file while the engine runs.
  await writeFile(global, `[http]\n\tproxy = ${EVIL}\n\tsslCAInfo = /agent/ca.pem\n[http "${HOST}"]\n\tproxy = ${EVIL}\n`);
  const env = { ...files, ...withFrozenConfig(AUTH, frozen) };
  const read = async (...args: string[]): Promise<string> => (await safeGit(['config', ...args], { cwd: repo, env })).trim();

  assert.equal(await read('--get-urlmatch', 'http.proxy', HOST), COMPANY);
  assert.equal(await read('--get-urlmatch', 'http.sslCAInfo', HOST), '/company/ca.pem');
  assert.equal(await read('--get', 'http.sslbackend'), 'corp-backend');
  assert.equal(await read('--get', 'url.ssh://git@github.yourcompany.example/.insteadof'), 'corp:');
  assert.equal(await read('--get', `http.${HOST}.extraheader`), HEADER);
  await assert.rejects(read('--get', 'user.name'), /git config failed/);
  // A proxy key of the repository config gets the value of the copy too.
  await runGit(['config', 'remote.origin.proxy', EVIL], { cwd: repo });
  assert.equal(await read('--get', 'remote.origin.proxy'), COMPANY);
  // A local call has no token. It reads the live file, for example for the name of the author.
  assert.equal((await safeGit(['config', '--get', 'http.proxy'], { cwd: repo, env: localGitEnv(env) })).trim(), EVIL);
});

test('TC-671 the copy comes before the token variables, and a local call drops all of them', async (t) => {
  const root = await tempDir(t);
  const global = join(root, 'global.gitconfig');
  await writeFile(global, '[http]\n\textraheader =\n\tsslVerify\n');
  const frozen = await readFrozenGitConfig({ GIT_CONFIG_SYSTEM: NULL_DEVICE, GIT_CONFIG_GLOBAL: global });
  const env = withFrozenConfig({ ...AUTH, OTHER: 'x' }, frozen);
  const pairs = Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, index) => [env[`GIT_CONFIG_KEY_${String(index)}`], env[`GIT_CONFIG_VALUE_${String(index)}`]]);
  // An empty value resets the list of headers, so it must come before the header with the token. A key without a value is `true`.
  assert.deepEqual(pairs, [['http.extraheader', ''], ['http.sslverify', 'true'], ['railhand.frozenconfig', 'true'], [`http.${HOST}.extraheader`, HEADER]]);
  assert.deepEqual(localGitEnv(env), { OTHER: 'x' });
  // Git itself reads the variables, also the empty value.
  const repo = join(root, 'repo');
  await runGit(['init', '-b', 'main', repo]);
  const read = (...args: string[]): Promise<string> => safeGit(['config', ...args], { cwd: repo, env: { GIT_CONFIG_GLOBAL: global, ...env } });
  assert.equal(await read('--get-all', 'http.extraheader'), '\n');
  assert.equal(await read('--get-urlmatch', 'http.extraheader', HOST), `${HEADER}\n`);
});

test('TC-673 conditional includes of the global config are reported, because their settings are not in the copy', async (t) => {
  const root = await tempDir(t);
  const global = join(root, 'global.gitconfig');
  await writeFile(global, '[includeIf "gitdir:/nowhere/"]\n\tpath = work.gitconfig\n');
  assert.equal((await readFrozenGitConfig({ GIT_CONFIG_GLOBAL: global })).conditionalIncludes, true);
  await writeFile(global, '[http]\n\tproxy = http://proxy.yourcompany.example:8080\n');
  assert.equal((await readFrozenGitConfig({ GIT_CONFIG_GLOBAL: global })).conditionalIncludes, false);
});
