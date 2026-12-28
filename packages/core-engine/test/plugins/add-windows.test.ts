import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { main } from '../../src/cli/main.ts';
import { addPlugin, type ExecFn } from '../../src/plugins/add.ts';
import { fakeExec, makeIo } from './add-helpers.ts';
import type { Call } from './add-helpers.ts';
import { moduleManifest, write } from './helpers.ts';

async function tarball(root: string): Promise<string> {
  await write(`${root}/src/package/package.json`, JSON.stringify({ name: '@yourcompany/plug', version: '1.2.3', railhand: moduleManifest('plug') }));
  const file = join(root, 'plug.tgz');
  assert.equal(spawnSync('tar', ['-czf', file, '-C', join(root, 'src'), 'package']).status, 0);
  return file;
}

test('TC-280 plugin add reads a tarball path with ~ from the home folder, and a scoped name is not changed', async (t) => {
  const home = await tempDir(t);
  await tarball(home);
  const calls: Call[] = [];
  const { io, err } = makeIo();
  const code = await main(['plugin', 'add', '~/plug.tgz'], { home, env: {}, exec: fakeExec(calls), tmpDir: home, io });
  assert.equal(code, 0, err.join('\n'));
  assert.ok(existsSync(join(home, '.railhand', 'plugins', 'yourcompany-plug')));
  assert.equal(calls.some((call) => call.command === 'npm'), false);

  const named: Call[] = [];
  await main(['plugin', 'add', '@yourcompany/plug@1.2.3'], { home, env: {}, exec: fakeExec(named), tmpDir: home, io: makeIo().io });
  assert.equal(named[0]?.args[1], '@yourcompany/plug@1.2.3');
});

test('TC-281 on Windows plugin add looks for tar in System32 first, because a tar of Git reads C: as a host name', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root);
  const paths = new Map<string, string | undefined>();
  const real = fakeExec([]);
  const exec: ExecFn = (command, args, options) => {
    paths.set(command, options?.env?.Path);
    return real(command, args, options);
  };
  const env = { SystemRoot: 'C:\\Windows', Path: 'C:\\Git\\usr\\bin' };
  const run = (platform: NodeJS.Platform, folder: string): Promise<number> => addPlugin({ source: file, pluginsDir: join(root, folder), exec, tmpDir: root, env, io: makeIo().io, platform });
  assert.equal(await run('win32', 'win'), 0);
  assert.equal(paths.get('tar'), 'C:\\Windows\\System32;C:\\Git\\usr\\bin');
  assert.equal(await run('linux', 'linux'), 0);
  assert.equal(paths.get('tar'), 'C:\\Git\\usr\\bin');
});
