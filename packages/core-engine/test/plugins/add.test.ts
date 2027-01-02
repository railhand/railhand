import { join } from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { addPlugin, pluginFolderName, type ExecFn } from '../../src/plugins/add.ts';
import { fakeExec, makeIo } from './add-helpers.ts';
import type { Call } from './add-helpers.ts';
import { moduleManifest, write } from './helpers.ts';

async function tarball(root: string, pkg: Record<string, unknown>, files: Record<string, string> = {}): Promise<string> {
  const src = `${root}/src-${String(Math.random()).slice(2)}`;
  await write(`${src}/package/package.json`, JSON.stringify(pkg));
  for (const [path, text] of Object.entries(files)) await write(`${src}/package/${path}`, text);
  const file = `${src}/plugin.tgz`;
  const run = spawnSync('tar', ['-czf', file, '-C', src, 'package']);
  assert.equal(run.status, 0);
  return file;
}

const pkg = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ name: '@yourcompany/plug', version: '1.2.3', railhand: moduleManifest('plug'), ...extra });

test('TC-224 a package with dependencies and no shrinkwrap exits 2 and leaves no folder', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root, pkg({ dependencies: { left: '1.0.0' } }));
  const calls: Call[] = [];
  const { io, err } = makeIo();
  const code = await addPlugin({ source: file, pluginsDir: `${root}/plugins`, exec: fakeExec(calls), tmpDir: root, env: {}, io });
  assert.equal(code, 2);
  assert.match(err.join('\n'), /no npm-shrinkwrap\.json/);
  assert.equal(existsSync(`${root}/plugins`), false);
  assert.equal(calls.some((call) => call.command === 'npm'), false);
});

test('TC-224 a package with a shrinkwrap is unpacked and npm ci runs in its folder', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root, pkg({ dependencies: { left: '1.0.0' } }), { 'npm-shrinkwrap.json': '{}', 'index.js': 'x' });
  const calls: Call[] = [];
  const { io, out } = makeIo();
  const code = await addPlugin({ source: file, pluginsDir: `${root}/plugins`, exec: fakeExec(calls), tmpDir: root, env: {}, io });
  assert.equal(code, 0);
  const target = join(root, 'plugins', 'yourcompany-plug');
  assert.ok(existsSync(`${target}/index.js`));
  const npm = calls.find((call) => call.command === 'npm');
  assert.deepEqual(npm?.args, ['ci', '--omit=dev', '--ignore-scripts']);
  // `npm ci` runs in the hidden folder that gets the name of the target at the end (AC-211.10).
  assert.match(npm.cwd?.slice(join(root, 'plugins').length + 1) ?? '', /^\.add-[0-9a-f]+$/);
  assert.match(out.join('\n'), /Installed @yourcompany\/plug@1\.2\.3/);
});

test('TC-224 a package with no dependencies needs no npm ci, and an installed folder is not replaced', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root, pkg());
  const calls: Call[] = [];
  const { io, err } = makeIo();
  const run = (): Promise<number> => addPlugin({ source: file, pluginsDir: `${root}/plugins`, exec: fakeExec(calls), tmpDir: root, env: {}, io });
  assert.equal(await run(), 0);
  assert.equal(calls.some((call) => call.command === 'npm'), false);
  assert.equal(await run(), 2);
  assert.match(err.join('\n'), /already exists/);
});

test('TC-224 a failed npm ci removes the folder, and a bad manifest or name exits 2', async (t) => {
  const root = await tempDir(t);
  const file = await tarball(root, pkg({ dependencies: { a: '1' } }), { 'npm-shrinkwrap.json': '{}' });
  const failed = makeIo();
  const exec = fakeExec([], () => ({ exitCode: 1, stderr: 'offline' }));
  assert.equal(await addPlugin({ source: file, pluginsDir: `${root}/plugins`, exec, tmpDir: root, env: {}, io: failed.io }), 1);
  assert.match(failed.err.join('\n'), /offline/);
  assert.equal(existsSync(`${root}/plugins/yourcompany-plug`), false);
  const noManifest = await tarball(root, { name: 'plain', version: '1.0.0' });
  const bad = makeIo();
  assert.equal(await addPlugin({ source: noManifest, pluginsDir: `${root}/plugins`, exec: fakeExec([]), tmpDir: root, env: {}, io: bad.io }), 2);
  assert.match(bad.err.join('\n'), /not a plugin: railhand/);
  const badName = await tarball(root, pkg({ name: '../evil' }));
  const named = makeIo();
  assert.equal(await addPlugin({ source: badName, pluginsDir: `${root}/plugins`, exec: fakeExec([]), tmpDir: root, env: {}, io: named.io }), 2);
  assert.match(named.err.join('\n'), /valid name/);
});

test('TC-224 name@version is fetched with npm pack, and failures of npm pack and tar give exit 1', async (t) => {
  const root = await tempDir(t);
  const real = await tarball(root, pkg());
  const calls: Call[] = [];
  copyFileSync(real, `${root}/fetched.tgz`);
  const { io } = makeIo();
  const exec: ExecFn = (command, args, options) => {
    if (command === 'npm') {
      calls.push({ command, args });
      const destination = args[args.indexOf('--pack-destination') + 1] ?? '';
      copyFileSync(`${root}/fetched.tgz`, `${destination}/fetched.tgz`);
      return Promise.resolve({ exitCode: 0, stdout: 'fetched.tgz\n', stderr: '', timedOut: false });
    }
    return fakeExec([])(command, args, options);
  };
  assert.equal(await addPlugin({ source: '@yourcompany/plug@1.2.3', pluginsDir: `${root}/p1`, exec, tmpDir: root, env: {}, io }), 0);
  assert.equal(calls[0]?.args[1], '@yourcompany/plug@1.2.3');
  const packFails = makeIo();
  assert.equal(await addPlugin({ source: 'nothing@1', pluginsDir: `${root}/p2`, exec: fakeExec([], () => ({ exitCode: 1, stderr: '404' })), tmpDir: root, env: {}, io: packFails.io }), 1);
  assert.match(packFails.err.join('\n'), /npm pack failed/);
  await write(`${root}/broken.tgz`, 'not a tarball');
  const tarFails = makeIo();
  assert.equal(await addPlugin({ source: `${root}/broken.tgz`, pluginsDir: `${root}/p3`, exec: fakeExec([]), tmpDir: root, env: {}, io: tarFails.io }), 1);
  assert.match(tarFails.err.join('\n'), /Cannot unpack/);
});

test('TC-224 the folder name of a scoped package has no slash', () => {
  assert.equal(pluginFolderName('@yourcompany/plug'), 'yourcompany-plug');
  assert.equal(pluginFolderName('plain'), 'plain');
});

/** The `package.json` of a dependency that a package brings in its `node_modules` folder. */
const bundled = (folder: string, dependencies: Record<string, string> = {}): Record<string, string> => ({
  [`node_modules/${folder}/package.json`]: JSON.stringify({ name: folder, version: '1.0.0', dependencies }),
});

test('TC-283 a package that brings all its dependencies installs with no npm ci, also with a shrinkwrap', async (t) => {
  const root = await tempDir(t);
  // `left` needs `deep` next to it and `inner` in its own folder.
  const files = { ...bundled('left', { deep: '1.0.0', inner: '1.0.0' }), ...bundled('deep'), ...bundled('left/node_modules/inner') };
  for (const [name, extra] of [['plain', {}], ['locked', { 'npm-shrinkwrap.json': '{}' }]] as const) {
    const file = await tarball(root, pkg({ dependencies: { left: '1.0.0' } }), { ...files, ...extra });
    const calls: Call[] = [];
    const { io } = makeIo();
    assert.equal(await addPlugin({ source: file, pluginsDir: `${root}/${name}`, exec: fakeExec(calls), tmpDir: root, env: {}, io }), 0);
    assert.ok(existsSync(`${root}/${name}/yourcompany-plug/node_modules/deep/package.json`));
    assert.equal(calls.some((call) => call.command === 'npm'), false);
  }
});

test('TC-284 a dependency that is not in the package and has no shrinkwrap exits 2 and is named', async (t) => {
  const root = await tempDir(t);
  const cases = [
    // `left` is in the package, but its own dependency `deep` is not.
    { dependencies: { left: '1.0.0' }, files: bundled('left', { deep: '1.0.0' }), missing: 'deep' },
    // A name that leaves the package folder never counts as present.
    { dependencies: { '../outside': '1.0.0' }, files: {}, missing: '../outside' },
  ];
  for (const { dependencies, files, missing } of cases) {
    const file = await tarball(root, pkg({ dependencies }), files);
    const calls: Call[] = [];
    const { io, err } = makeIo();
    assert.equal(await addPlugin({ source: file, pluginsDir: `${root}/plugins`, exec: fakeExec(calls), tmpDir: root, env: {}, io }), 2);
    assert.ok(err.join('\n').includes(`does not contain the runtime dependency ${missing} and has no npm-shrinkwrap.json`), err.join('\n'));
    assert.equal(existsSync(`${root}/plugins`), false);
    assert.equal(calls.some((call) => call.command === 'npm'), false);
  }
});

test('TC-285 npm ci gets the shrinkwrap as package-lock.json, because npm 12 does not read a shrinkwrap', async (t) => {
  const root = await tempDir(t);
  const lock = '{"lockfileVersion":3}';
  const file = await tarball(root, pkg({ dependencies: { left: '1.0.0' } }), { 'npm-shrinkwrap.json': lock });
  let seen: string | undefined;
  const exec = fakeExec([], (call) => {
    seen = readFileSync(`${call.cwd ?? ''}/package-lock.json`, 'utf8');
    return {};
  });
  const { io } = makeIo();
  assert.equal(await addPlugin({ source: file, pluginsDir: `${root}/plugins`, exec, tmpDir: root, env: {}, io }), 0);
  assert.equal(seen, lock);
});
