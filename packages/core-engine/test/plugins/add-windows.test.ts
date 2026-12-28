import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { test } from 'node:test';
import { runGit, tempDir } from '@railhand/core-testkit';
import { main } from '../../src/cli/main.ts';
import { exec } from '../../src/platform/exec.ts';
import { addPlugin, type ExecFn } from '../../src/plugins/add.ts';
import { snapshotEnv } from '../../src/runs/sandbox.ts';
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

/** On Windows only `usr\\bin` of Git for Windows is on PATH, so `tar` is the GNU one and the `tar` of Windows is not found. */
async function envWithGnuTar(): Promise<Record<string, string>> {
  const own = snapshotEnv(process.env);
  if (process.platform !== 'win32') return own;
  const shell = win32.normalize((await runGit(['var', 'GIT_SHELL_PATH'])).trim());
  return { Path: win32.dirname(shell), SystemRoot: own.SystemRoot ?? 'C:\\Windows' };
}

test('TC-281 plugin add gives tar a local archive name, so it works with the GNU tar of Git and without the tar of Windows', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root);
  const calls: Call[] = [];
  const recording: ExecFn = (command, args, options) => {
    calls.push({ command, args, cwd: options?.cwd });
    return exec(command, args, options);
  };
  const { io, err } = makeIo();
  const code = await addPlugin({ source: file, pluginsDir: join(root, 'plugins'), exec: recording, tmpDir: root, env: await envWithGnuTar(), io });
  assert.equal(code, 0, err.join('\n'));
  assert.deepEqual(calls.map((call) => [call.command, call.args[1], call.cwd]), [['tar', './plug.tgz', root]]);
  // GNU tar reads a `\` in the folder after `-C` as the start of an escape sequence.
  assert.doesNotMatch(calls[0]?.args[3] ?? '', /\\/);
});

test('TC-282 plugin add warns and installs nothing when tar is missing or fails, and it does not throw', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root);
  const broken: ExecFn = () => Promise.resolve({ exitCode: 2, stdout: '', stderr: 'tar: broken', timedOut: false, stalled: false });
  const cases: [ExecFn, Record<string, string>, RegExp][] = [
    [exec, { PATH: join(root, 'no-programs') }, /Cannot start tar: not found on PATH/],
    [broken, {}, /tar: broken/],
  ];
  for (const [run, env, reason] of cases) {
    const { io, err } = makeIo();
    const code = await addPlugin({ source: file, pluginsDir: join(root, 'plugins'), exec: run, tmpDir: root, env, io });
    assert.equal(code, 1);
    assert.match(err.join('\n'), /^Warning: Cannot unpack .*plug\.tgz, so the plugin is not installed\. /);
    assert.match(err.join('\n'), reason);
  }
  assert.equal(existsSync(join(root, 'plugins')), false);
  assert.deepEqual((await readdir(root)).filter((name) => name.startsWith('railhand-add-')), []);
});
