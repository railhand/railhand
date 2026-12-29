import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { link, mkdir, symlink, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { addPlugin } from '../../src/plugins/add.ts';
import type { ExecFn } from '../../src/plugins/add.ts';
import { fakeExec, makeIo } from './add-helpers.ts';
import { moduleManifest, write } from './helpers.ts';

const PKG = { name: '@yourcompany/plug', version: '1.0.0', railhand: moduleManifest('plug') };

/** Makes the folder `<root>/src/package` with a valid `package.json`. `extra` adds the hostile parts. */
async function sourceOf(root: string, extra: (pkgDir: string) => Promise<void>): Promise<string> {
  const src = `${root}/src`;
  await write(`${src}/package/package.json`, JSON.stringify(PKG));
  await extra(`${src}/package`);
  return src;
}

function tar(args: string[]): void {
  const run = spawnSync('tar', args);
  assert.equal(run.status, 0, run.stderr.toString());
}

async function run(root: string, source: string, exec: ExecFn = fakeExec([])): Promise<{ code: number; err: string[] }> {
  const { io, err } = makeIo();
  const code = await addPlugin({ source, pluginsDir: `${root}/plugins`, exec, tmpDir: root, env: {}, io });
  return { code, err };
}

test('plugin add refuses a tarball with an absolute symlink and writes nothing', async (t) => {
  const root = await tempDir(t);
  const system = { refusedLink: false };
  const src = await sourceOf(root, async (dir) => {
    try {
      await symlink('/etc', `${dir}/link`);
    } catch (error) {
      // Windows without Developer Mode refuses a symlink. Every other error is a failure of the test.
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
      system.refusedLink = true;
    }
  });
  if (system.refusedLink) {
    t.skip('this system refuses to make a symlink (EPERM)');
    return;
  }
  tar(['-czf', `${root}/bad.tgz`, '-C', src, 'package']);
  const { code, err } = await run(root, `${root}/bad.tgz`);
  assert.equal(code, 2);
  assert.match(err.join('\n'), /link/);
  assert.equal(existsSync(`${root}/plugins`), false);
});

test('plugin add refuses a tarball with a hard link and writes nothing', async (t) => {
  const root = await tempDir(t);
  const src = await sourceOf(root, async (dir) => {
    await writeFile(`${dir}/a.js`, 'x');
    await link(`${dir}/a.js`, `${dir}/b.js`);
  });
  tar(['-czf', `${root}/bad.tgz`, '-C', src, 'package']);
  const { code } = await run(root, `${root}/bad.tgz`);
  assert.equal(code, 2);
  assert.equal(existsSync(`${root}/plugins`), false);
});

test('plugin add refuses a tarball with a special file and writes nothing', { skip: process.platform === 'win32' }, async (t) => {
  const root = await tempDir(t);
  const src = await sourceOf(root, () => {
    const made = spawnSync('mkfifo', [`${root}/src/package/pipe`]);
    assert.equal(made.status, 0);
    return Promise.resolve();
  });
  tar(['-czf', `${root}/bad.tgz`, '-C', src, 'package']);
  const { code } = await run(root, `${root}/bad.tgz`);
  assert.equal(code, 2);
  assert.equal(existsSync(`${root}/plugins`), false);
});

test('plugin add never writes a file outside the folders for a tarball with a .. entry', async (t) => {
  const root = await tempDir(t);
  const src = await sourceOf(root, () => Promise.resolve());
  await writeFile(`${src}/evil.txt`, 'x');
  await mkdir(`${root}/tmp`);
  tar(['-czf', `${root}/bad.tgz`, '-P', '-C', `${src}/package`, '../evil.txt', '../package/package.json']);
  const { io } = makeIo();
  const code = await addPlugin({ source: `${root}/bad.tgz`, pluginsDir: `${root}/plugins`, exec: fakeExec([]), tmpDir: `${root}/tmp`, env: {}, io });
  assert.notEqual(code, 0);
  assert.equal(existsSync(`${root}/evil.txt`), false);
  assert.equal(existsSync(`${root}/plugins`), false);
});

test('plugin add removes the half made folder when a step after the copy fails', async (t) => {
  const root = await tempDir(t);
  const src = await sourceOf(root, (dir) => writeFile(`${dir}/npm-shrinkwrap.json`, '{}'));
  const withDeps = { ...PKG, dependencies: { a: '1' } };
  await write(`${src}/package/package.json`, JSON.stringify(withDeps));
  tar(['-czf', `${root}/ok.tgz`, '-C', src, 'package']);
  const real = fakeExec([]);
  const exec: ExecFn = (command, args, options) => (command === 'npm' ? Promise.reject(new Error('disk full')) : real(command, args, options));
  await assert.rejects(run(root, `${root}/ok.tgz`, exec), /disk full/);
  assert.equal(existsSync(`${root}/plugins/yourcompany-plug`), false);
});
