import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  assetName,
  extractArchive,
  install,
  main,
  sha256Hex,
  type InstallDeps,
  type Pins,
} from '../install-gitleaks.ts';
import { runCapture } from '../lib/run.ts';
import { makeTree } from './helpers.ts';

const BYTES = new TextEncoder().encode('fake archive');
const LINUX = 'gitleaks_9.9.9_linux_x64.tar.gz';

function fakeDeps(log: string[], urls: string[] = []): InstallDeps {
  return {
    fetchBytes: (url) => {
      urls.push(url);
      return Promise.resolve(BYTES);
    },
    extract: async (_archive, dest, binary) => {
      await writeFile(join(dest, binary), 'binary');
    },
    log: (line) => log.push(line),
  };
}

test('install-gitleaks picks the release asset for each platform', () => {
  assert.equal(assetName('9.9.9', 'linux', 'x64'), 'gitleaks_9.9.9_linux_x64.tar.gz');
  assert.equal(assetName('9.9.9', 'linux', 'arm64'), 'gitleaks_9.9.9_linux_arm64.tar.gz');
  assert.equal(assetName('9.9.9', 'darwin', 'arm64'), 'gitleaks_9.9.9_darwin_arm64.tar.gz');
  // Intel Macs are not supported (decision D-83).
  assert.throws(() => assetName('9.9.9', 'darwin', 'x64'), /Intel Macs are not supported/);
  assert.equal(assetName('9.9.9', 'win32', 'x64'), 'gitleaks_9.9.9_windows_x64.zip');
  assert.throws(() => assetName('9.9.9', 'freebsd', 'x64'), /not supported/);
  assert.throws(() => assetName('9.9.9', 'linux', 'riscv64'), /not supported/);
});

test('install-gitleaks installs a download whose SHA-256 matches the pin', async (t) => {
  const dest = await makeTree(t, {});
  const logs: string[] = [];
  const urls: string[] = [];
  const pins: Pins = { version: '9.9.9', assets: { [LINUX]: sha256Hex(BYTES) } };
  const path = await install({ pins, dest, platform: 'linux', arch: 'x64', deps: fakeDeps(logs, urls) });
  assert.equal(path, join(dest, 'gitleaks'));
  assert.equal(await readFile(path, 'utf8'), 'binary');
  assert.deepEqual(urls, [`https://github.com/gitleaks/gitleaks/releases/download/v9.9.9/${LINUX}`]);
});

test('install-gitleaks uses the .exe name on Windows and writes GITHUB_PATH', async (t) => {
  const dest = await makeTree(t, {});
  const githubPath = join(dest, 'github-path.txt');
  const asset = 'gitleaks_9.9.9_windows_x64.zip';
  const pins: Pins = { version: '9.9.9', assets: { [asset]: sha256Hex(BYTES) } };
  const path = await install({ pins, dest, platform: 'win32', arch: 'x64', deps: fakeDeps([]), githubPath });
  assert.equal(path, join(dest, 'gitleaks.exe'));
  assert.equal(await readFile(githubPath, 'utf8'), `${dest}\n`);
});

test('install-gitleaks stops when the SHA-256 differs and installs nothing', async (t) => {
  const dest = await makeTree(t, {});
  const pins: Pins = { version: '9.9.9', assets: { [LINUX]: 'a'.repeat(64) } };
  await assert.rejects(
    install({ pins, dest, platform: 'linux', arch: 'x64', deps: fakeDeps([]) }),
    /SHA-256 of gitleaks_9\.9\.9_linux_x64\.tar\.gz does not match/,
  );
  await assert.rejects(access(join(dest, 'gitleaks')));
});

test('install-gitleaks stops when no checksum is pinned', async (t) => {
  const dest = await makeTree(t, {});
  const pins: Pins = { version: '9.9.9', assets: { [LINUX]: null } };
  await assert.rejects(
    install({ pins, dest, platform: 'linux', arch: 'x64', deps: fakeDeps([]) }),
    /No SHA-256 is pinned/,
  );
  await assert.rejects(
    install({ pins: { version: '9.9.9', assets: {} }, dest, platform: 'linux', arch: 'x64', deps: fakeDeps([]) }),
    /No SHA-256 is pinned/,
  );
});

test('install-gitleaks pin mode prints the SHA-256 of every asset without installing', async (t) => {
  const dest = await makeTree(t, {});
  const logs: string[] = [];
  const pins: Pins = { version: '9.9.9', assets: { [LINUX]: null, 'gitleaks_9.9.9_windows_x64.zip': null } };
  const code = await main(['--pin', '--dest', dest], {}, { ...fakeDeps(logs), pins });
  assert.equal(code, 0);
  const printed = JSON.parse(logs.join('\n')) as Pins;
  assert.equal(printed.version, '9.9.9');
  assert.equal(printed.assets[LINUX], sha256Hex(BYTES));
  await assert.rejects(access(join(dest, 'gitleaks')));
});

test('install-gitleaks main installs into --dest and reports a failure with exit code 1', async (t) => {
  const dest = await makeTree(t, {});
  const logs: string[] = [];
  const good: Pins = { version: '9.9.9', assets: { [LINUX]: sha256Hex(BYTES) } };
  const ok = await main(['--dest', dest, '--platform', 'linux', '--arch', 'x64'], {}, { ...fakeDeps(logs), pins: good });
  assert.equal(ok, 0);
  const bad: Pins = { version: '9.9.9', assets: { [LINUX]: 'b'.repeat(64) } };
  const failed = await main(['--dest', dest, '--platform', 'linux', '--arch', 'x64'], {}, { ...fakeDeps(logs), pins: bad });
  assert.equal(failed, 1);
  assert.match(logs.join('\n'), /does not match/);
});

test('install-gitleaks main reads the pinned file of the repository by default', async (t) => {
  const dest = await makeTree(t, {});
  const logs: string[] = [];
  // The fake download never matches a real pinned checksum, so the install must stop.
  const code = await main(['--dest', dest, '--platform', 'linux', '--arch', 'x64'], {}, { ...fakeDeps(logs) });
  assert.equal(code, 1);
  assert.match(logs.join('\n'), /No SHA-256 is pinned|does not match/);
});

test('install-gitleaks extracts a real tar.gz with the system tar', async (t) => {
  const root = await makeTree(t, { 'src/gitleaks': 'binary text' });
  const made = (await runCapture('tar', ['-czf', join(root, 'a.tar.gz'), '-C', join(root, 'src'), 'gitleaks'], root)).code;
  if (made !== 0) {
    t.skip('tar is not available');
    return;
  }
  await mkdir(join(root, 'out'));
  await extractArchive(join(root, 'a.tar.gz'), join(root, 'out'), 'gitleaks');
  assert.equal(await readFile(join(root, 'out/gitleaks'), 'utf8'), 'binary text');
  await assert.rejects(extractArchive(join(root, 'missing.tar.gz'), join(root, 'out'), 'gitleaks'), /tar failed|Could not|failed/);
});
