import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { startFakeHttp, tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { addPlugin } from '../../src/plugins/add.ts';
import { makeIo } from './add-helpers.ts';
import { moduleManifest, write } from './helpers.ts';

// These tests run the real `npm` of the computer with an own home folder and a registry on 127.0.0.1.

const PKG = { name: 'yourcompany-plug', version: '1.2.3', railhand: moduleManifest('plug') };

/** Only what `npm` needs to start, and the home folder of the test, so no file and no variable of the person is used. */
function npmEnv(home: string): Record<string, string> {
  const kept = ['PATH', 'Path', 'PATHEXT', 'ComSpec', 'SystemRoot', 'TEMP', 'TMP'].flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return { ...Object.fromEntries(kept), HOME: home, USERPROFILE: home, APPDATA: join(home, 'appdata'), LOCALAPPDATA: join(home, 'appdata'), NPM_CONFIG_UPDATE_NOTIFIER: 'false', NPM_CONFIG_FETCH_RETRIES: '0' };
}

/** A registry that has one package, named by the `.npmrc` of the home folder. */
async function registry(t: TestContext, root: string): Promise<void> {
  await write(join(root, 'src', 'package', 'package.json'), JSON.stringify(PKG));
  const file = join(root, 'published.tgz');
  assert.equal(spawnSync('tar', ['-czf', file, '-C', join(root, 'src'), 'package']).status, 0);
  const server = await startFakeHttp([], t);
  const dist = { tarball: `${server.url}/tarball.tgz`, integrity: `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}` };
  server.addRoute({ method: 'GET', path: '/yourcompany-plug', json: { name: PKG.name, 'dist-tags': { latest: PKG.version }, versions: { [PKG.version]: { ...PKG, dist } } } });
  server.addRoute({ method: 'GET', path: '/tarball.tgz', fixture: file });
  server.addRoute({ method: 'GET', path: '/nothing', status: 404, json: { error: 'Not found' } });
  await write(join(root, 'home', '.npmrc'), `registry=${server.url}/\n`);
}

/** Runs `plugin add` while the current folder is a project with an own `.npmrc` that would break the download. */
async function addFromProject(t: TestContext, source: string): Promise<{ root: string; code: number; err: string }> {
  const root = await tempDir(t);
  await registry(t, root);
  const project = join(root, 'my project');
  await write(join(project, 'package.json'), '{}');
  await write(join(project, '.npmrc'), 'registry=http://127.0.0.1:9/\nmin-release-age=7\njson=true\n');
  await write(join(project, 'my plugin', 'package.json'), JSON.stringify(PKG));
  const before = process.cwd();
  process.chdir(project);
  t.after(() => { process.chdir(before); });
  const { io, err } = makeIo();
  await mkdir(join(root, 'tmp'));
  const code = await addPlugin({ source, pluginsDir: join(root, 'plugins'), exec, tmpDir: join(root, 'tmp'), env: npmEnv(join(root, 'home')), io });
  // Windows cannot remove the current folder of a process.
  process.chdir(before);
  return { root, code, err: err.join('\n') };
}

const installed = (root: string): boolean => existsSync(join(root, 'plugins', 'yourcompany-plug', 'package.json'));

test('TC-295 plugin add does not read the .npmrc of the current project, and the .npmrc of the home folder applies', async (t) => {
  const { root, code, err } = await addFromProject(t, 'yourcompany-plug@1.2.3');
  assert.equal(code, 0, err);
  assert.ok(installed(root));
});

test('TC-295 a failed npm pack shows the reason that npm gives', async (t) => {
  const { code, err } = await addFromProject(t, 'nothing@1.0.0');
  assert.equal(code, 1);
  assert.match(err, /^npm pack failed for nothing@1\.0\.0: [\s\S]*E404/);
});

test('TC-295 a relative folder, also with file: or after a name, is read from the current folder', async (t) => {
  for (const source of ['./my plugin', 'file:my plugin', 'yourcompany-plug@file:my plugin']) {
    const { root, code, err } = await addFromProject(t, source);
    assert.equal(code, 0, `${source}: ${err}`);
    assert.ok(installed(root), source);
  }
});
