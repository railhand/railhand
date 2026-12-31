import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main } from '@railhand/core-engine';
import { distributionDirOf } from '../src/dist-dir.ts';

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, '..');
const modulesDir = join(packageDir, '..', 'modules');
const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
  version: string;
  bin: Record<string, string>;
  dependencies: Record<string, string>;
  files: string[];
};

/** Plugins, not bundled (AC-1001.2). */
const NOT_BUNDLED = ['auth-ldap', 'auth-oidc'];

function run(args: string[], cwd: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ['--conditions=source', join(packageDir, 'src', 'bin.ts'), ...args], { cwd, env: { PATH: process.env.PATH ?? '' }, timeout: 60_000 });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => { resolveRun({ code, stdout, stderr }); });
  });
}

test('TC-1001 the bin entry is dist/bin.js', () => {
  assert.deepEqual(manifest.bin, { 'railhand': './dist/bin.js' });
  assert.ok(manifest.files.includes('dist') && manifest.files.includes('examples'));
});

test('TC-1001 distributionDirOf gives the package folder for src and dist files', () => {
  const root = resolve('/x/node_modules/@railhand/cli');
  assert.equal(distributionDirOf(pathToFileURL(join(root, 'dist', 'bin.js')).href), root);
  assert.equal(distributionDirOf(pathToFileURL(join(root, 'src', 'bin.ts')).href), root);
});

test('TC-1001 dependencies hold every bundled module and both packs, and no login plugin', () => {
  const workspaceNames = readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NOT_BUNDLED.includes(entry.name))
    .map((entry) => entry.name);
  for (const folder of workspaceNames) {
    const name = (JSON.parse(readFileSync(join(modulesDir, folder, 'package.json'), 'utf8')) as { name: string }).name;
    assert.ok(name in manifest.dependencies, `${name} is a dependency`);
  }
  for (const pack of ['@railhand/prompts', '@railhand/best-practices', '@railhand/core-engine', '@railhand/core-api']) {
    assert.ok(pack in manifest.dependencies, `${pack} is a dependency`);
  }
  for (const folder of NOT_BUNDLED) assert.ok(!(`@railhand/${folder}` in manifest.dependencies), `${folder} is not bundled`);
  for (const [name, version] of Object.entries(manifest.dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/, `${name} has an exact version`);
});

test('TC-1001 bin.ts runs main: --help prints the commands', async () => {
  const result = await run(['--help'], packageDir);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /doctor/);
  assert.match(result.stdout, /config show/);
});

test('TC-876 railhand --version prints the version of the cli package and exits with 0', async () => {
  const result = await run(['--version'], packageDir);
  assert.deepEqual([result.code, result.stdout, result.stderr], [0, `${manifest.version}\n`, '']);
});

test('TC-1001 an unknown command exits with code 2', async () => {
  const result = await run(['nope'], packageDir);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Unknown command "nope"/);
});

test('TC-1001 doctor lists the bundled modules and both packs, and skips packages without a manifest', async () => {
  const home = mkdtempSync(join(tmpdir(), 'railhand-cli-doctor-'));
  const emptyBin = mkdtempSync(join(tmpdir(), 'railhand-cli-nobin-'));
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (text: string) => void out.push(text), err: (text: string) => void err.push(text) };
  const env = { PATH: emptyBin };
  // No code host and no web block, so no module check calls a network.
  const config = join(home, 'config.yaml');
  writeFileSync(config, `mode: local\nuser: { name: jdoe }\nmarkdown: { dir: ${join(home, 'stories')} }\n`);
  try {
    await main(['doctor', '--config', config], { io, env, home, distributionDir: packageDir });
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(emptyBin, { recursive: true, force: true });
  }
  const text = out.join('\n');
  const listed = out.filter((line) => /^@railhand\/\S+ \d/.test(line)).map((line) => line.split(' ')[0]);
  const expected = Object.keys(manifest.dependencies).filter((name) => !['core-api', 'core-engine'].some((core) => name.endsWith(`/${core}`)));
  assert.deepEqual([...listed].sort(), [...expected].sort());
  assert.match(text, /@railhand\/prompts \S+ \(prompt-pack/);
  assert.match(text, /@railhand\/best-practices \S+ \(best-practices-pack/);
  assert.doesNotMatch(text, /auth-oidc|auth-ldap/);
  assert.doesNotMatch(err.join('\n') + text, /is not installed/);
});
