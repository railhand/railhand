import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { RENAME_RETRY_WAITS_MS } from '../../src/platform/files.ts';
import type { FileOps } from '../../src/platform/files.ts';
import { addPlugin } from '../../src/plugins/add.ts';
import type { ExecFn } from '../../src/plugins/add.ts';
import { discoverPlugins } from '../../src/plugins/discover.ts';
import { fakeExec, makeIo } from './add-helpers.ts';
import { moduleManifest, write } from './helpers.ts';

/** A tarball of a plugin that needs `npm ci`, so a test can look at the folders while the install runs. */
async function setUp(t: TestContext): Promise<{ root: string; plugins: string; target: string; source: string }> {
  const root = await tempDir(t);
  const pkg = { name: '@yourcompany/plug', version: '1.0.0', dependencies: { left: '1.0.0' }, railhand: moduleManifest('plug') };
  await write(join(root, 'src', 'package', 'package.json'), JSON.stringify(pkg));
  await write(join(root, 'src', 'package', 'npm-shrinkwrap.json'), '{}');
  const source = join(root, 'plug.tgz');
  assert.equal(spawnSync('tar', ['-czf', source, '-C', join(root, 'src'), 'package']).status, 0);
  // A space in the path, as in many home folders of Windows and macOS.
  const plugins = join(root, 'my plugins');
  return { root, plugins, target: join(plugins, 'yourcompany-plug'), source };
}

async function run(paths: Awaited<ReturnType<typeof setUp>>, exec: ExecFn = fakeExec([]), files?: FileOps): Promise<{ code: number; err: string }> {
  const { io, err } = makeIo();
  const code = await addPlugin({ source: paths.source, pluginsDir: paths.plugins, exec, tmpDir: paths.root, env: {}, io, ...(files === undefined ? {} : { files }) });
  return { code, err: err.join('\n') };
}

/** An error of `rename` as Windows gives it while another program holds a file of the folder. */
const locked = (): Promise<never> => Promise.reject(Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }));

test('TC-296 the plugin is made in a folder that the start skips, and it gets its name only when it is complete', async (t) => {
  const paths = await setUp(t);
  const during: { names: string[]; found: number; errors: number; cwdName: string }[] = [];
  const recording = fakeExec([]);
  const exec: ExecFn = (command, args, options) => {
    if (command === 'npm') {
      // A process that is stopped here leaves exactly this.
      const found = discoverPlugins({ pluginsDir: paths.plugins });
      during.push({ names: readdirSync(paths.plugins), found: found.candidates.length, errors: found.errors.length, cwdName: options?.cwd ?? '' });
    }
    return recording(command, args, options);
  };
  const { code, err } = await run(paths, exec);
  assert.equal(code, 0, err);
  assert.equal(during.length, 1);
  const [state] = during;
  assert.equal(state?.names.length, 1);
  assert.match(state.names[0] ?? '', /^\.add-/);
  assert.equal(state.cwdName, join(paths.plugins, state.names[0] ?? ''));
  assert.deepEqual([state.found, state.errors], [0, 0]);
  assert.deepEqual(readdirSync(paths.plugins), ['yourcompany-plug']);
});

test('TC-296 a failed install and an exception leave no folder', async (t) => {
  const paths = await setUp(t);
  const failed = await run(paths, fakeExec([], () => ({ exitCode: 1, stderr: 'offline' })));
  assert.equal(failed.code, 1);
  assert.deepEqual(readdirSync(paths.plugins), []);
  const throwing: ExecFn = (command, args, options) => (command === 'npm' ? Promise.reject(new Error('boom')) : fakeExec([])(command, args, options));
  await assert.rejects(run(paths, throwing), /boom/);
  assert.deepEqual(readdirSync(paths.plugins), []);
});

test('TC-296 on Windows a rename that a locked folder refuses is tried again', async (t) => {
  const paths = await setUp(t);
  const waits: number[] = [];
  let calls = 0;
  const files: FileOps = {
    platform: 'win32',
    rename: (from, to) => (++calls < 3 ? locked() : rename(from, to)),
    sleep: (ms) => Promise.resolve(void waits.push(ms)),
  };
  const { code, err } = await run(paths, fakeExec([]), files);
  assert.equal(code, 0, err);
  assert.deepEqual(waits, RENAME_RETRY_WAITS_MS.slice(0, 2));
  assert.ok(existsSync(join(paths.target, 'package.json')));
});

test('TC-296 a folder that stays locked gives a message and leaves no folder', async (t) => {
  const paths = await setUp(t);
  const { code, err } = await run(paths, fakeExec([]), { platform: 'win32', rename: locked, sleep: () => Promise.resolve() });
  assert.equal(code, 1);
  assert.match(err, /^Cannot move the new plugin into .*yourcompany-plug: EPERM.*run plugin add again$/);
  assert.deepEqual(readdirSync(paths.plugins), []);
});

test('TC-296 a folder that another run made in the meantime stays as it is', async (t) => {
  const paths = await setUp(t);
  const exec: ExecFn = async (command, args, options) => {
    if (command === 'npm') await write(join(paths.target, 'package.json'), 'theirs');
    return fakeExec([])(command, args, options);
  };
  const { code, err } = await run(paths, exec);
  assert.equal(code, 2);
  assert.match(err, /already exists/);
  assert.deepEqual(readdirSync(paths.plugins), ['yourcompany-plug']);
  assert.deepEqual(readdirSync(paths.target), ['package.json']);
});
