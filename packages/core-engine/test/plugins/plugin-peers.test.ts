import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';
import type { ExecResult } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { addPlugin, type ExecFn } from '../../src/plugins/add.ts';
import { loadPlugins } from '../../src/plugins/load.ts';

/** A copy of the real module `auth-oidc` (its source, run as TypeScript) in a `plugins/` folder outside the workspace, without `node_modules`. */
async function copyOidc(t: TestContext): Promise<{ root: string; pluginsDir: string; dir: string }> {
  const root = await tempDir(t);
  const source = dirname(fileURLToPath(import.meta.resolve('@railhand/auth-oidc/package.json')));
  const pluginsDir = join(root, 'plugins');
  const dir = join(pluginsDir, 'railhand-auth-oidc');
  await mkdir(dir, { recursive: true });
  await cp(join(source, 'src'), join(dir, 'src'), { recursive: true });
  const pkg = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')) as Record<string, unknown>;
  pkg.exports = { '.': './src/index.ts' };
  await writeFile(join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
  return { root, pluginsDir, dir };
}

test('TC-217 a real module in plugins.dir without node_modules loads through the real loader', async (t) => {
  const { pluginsDir, dir } = await copyOidc(t);
  const found = await loadPlugins({ pluginsDir });
  assert.deepEqual(found.errors, []);
  assert.equal(found.plugins.length, 1);
  assert.equal(found.plugins[0]?.provider?.id, 'oidc');
  assert.ok((await lstat(join(dir, 'node_modules', 'zod'))).isSymbolicLink());
  assert.ok((await lstat(join(dir, 'node_modules', '@railhand', 'core-api'))).isSymbolicLink());
});

test('TC-217 a real folder in node_modules is never replaced by a link', async (t) => {
  const { pluginsDir, dir } = await copyOidc(t);
  await mkdir(join(dir, 'node_modules', 'zod'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'zod', 'package.json'), JSON.stringify({ name: 'zod', version: '4.0.0' }));
  await writeFile(join(dir, 'node_modules', 'zod', 'marker.txt'), 'mine');
  await loadPlugins({ pluginsDir, coreZodVersion: '4.1.0' });
  assert.equal((await lstat(join(dir, 'node_modules', 'zod'))).isSymbolicLink(), false);
  assert.equal(await readFile(join(dir, 'node_modules', 'zod', 'marker.txt'), 'utf8'), 'mine');
  assert.ok((await lstat(join(dir, 'node_modules', '@railhand', 'core-api'))).isSymbolicLink());
});

test('TC-224 plugin add of a package without dependencies links the peers, and the plugin then loads', async (t) => {
  const { root, dir } = await copyOidc(t);
  const stage = join(root, 'stage');
  await mkdir(stage, { recursive: true });
  await cp(dir, join(stage, 'package'), { recursive: true });
  const tgz = join(root, 'plugin.tgz');
  assert.equal(spawnSync('tar', ['-czf', tgz, '-C', stage, 'package']).status, 0);
  const installed = join(root, 'installed');
  const exec: ExecFn = (command, args, options) => {
    const run = spawnSync(command, args, { encoding: 'utf8', cwd: options?.cwd });
    return Promise.resolve<ExecResult>({ exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr, timedOut: false });
  };
  const out: string[] = [];
  const code = await addPlugin({ source: tgz, pluginsDir: installed, exec, tmpDir: root, env: {}, io: { out: (text) => out.push(text), err: (text) => out.push(text) } });
  assert.equal(code, 0, out.join('\n'));
  assert.ok((await lstat(join(installed, 'railhand-auth-oidc', 'node_modules', 'zod'))).isSymbolicLink());
  const found = await loadPlugins({ pluginsDir: installed });
  assert.deepEqual(found.errors, []);
});

test('TC-224 npm pack, tar and npm ci run with a time limit and the abort signal', async (t) => {
  const { root, dir } = await copyOidc(t);
  await writeFile(join(dir, 'npm-shrinkwrap.json'), '{}');
  const stage = join(root, 'stage2');
  await mkdir(stage, { recursive: true });
  await cp(dir, join(stage, 'package'), { recursive: true });
  const tgz = join(root, 'plugin2.tgz');
  assert.equal(spawnSync('tar', ['-czf', tgz, '-C', stage, 'package']).status, 0);
  const seen: { command: string; timeoutMs: number | undefined; signal: AbortSignal | undefined }[] = [];
  const exec: ExecFn = async (command, args, options) => {
    seen.push({ command: `${command} ${args[0] ?? ''}`, timeoutMs: options?.timeoutMs, signal: options?.signal });
    if (command === 'npm' && args[0] === 'pack') {
      await cp(tgz, join(args[args.indexOf('--pack-destination') + 1] ?? '', 'plugin2.tgz'));
      return { exitCode: 0, stdout: 'plugin2.tgz\n', stderr: '', timedOut: false };
    }
    if (command === 'tar') {
      const run = spawnSync(command, args, { encoding: 'utf8', cwd: options?.cwd });
      return { exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr, timedOut: false };
    }
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
  };
  const controller = new AbortController();
  const io = { out: () => undefined, err: () => undefined };
  const code = await addPlugin({ source: 'name@1.0.0', pluginsDir: join(root, 'p'), exec, tmpDir: root, env: {}, io, signal: controller.signal });
  assert.equal(code, 0);
  assert.deepEqual(seen.map((call) => call.command), ['npm pack', 'tar -xzf', 'npm ci']);
  for (const call of seen) {
    assert.ok(call.timeoutMs !== undefined && call.timeoutMs > 0 && call.timeoutMs <= 900_000, call.command);
    assert.equal(call.signal, controller.signal);
  }
});

test('TC-224 a tool that hit its time limit gives exit code 1 and a clear message, and no folder stays', async (t) => {
  const { root, dir } = await copyOidc(t);
  await writeFile(join(dir, 'npm-shrinkwrap.json'), '{}');
  const stage = join(root, 'stage3');
  await mkdir(stage, { recursive: true });
  await cp(dir, join(stage, 'package'), { recursive: true });
  const tgz = join(root, 'plugin3.tgz');
  assert.equal(spawnSync('tar', ['-czf', tgz, '-C', stage, 'package']).status, 0);
  const exec: ExecFn = (command, args, options) => {
    if (command === 'npm') return Promise.resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: true });
    const run = spawnSync(command, args, { encoding: 'utf8', cwd: options?.cwd });
    return Promise.resolve({ exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr, timedOut: false });
  };
  const errors: string[] = [];
  const code = await addPlugin({ source: tgz, pluginsDir: join(root, 'p'), exec, tmpDir: root, env: {}, io: { out: () => undefined, err: (text) => errors.push(text) } });
  assert.equal(code, 1);
  assert.match(errors.join('\n'), /time limit/);
  assert.equal(await lstat(join(root, 'p', 'railhand-auth-oidc')).then(() => true, () => false), false);
});
