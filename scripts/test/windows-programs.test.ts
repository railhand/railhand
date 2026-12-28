import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractArchive, tarHint, tarProgram } from '../install-gitleaks.ts';
import { runCapture } from '../lib/run.ts';
import { makeTree } from './helpers.ts';

test('TC-1008 the script runner starts npm, which is a .cmd file on Windows', async () => {
  const result = await runCapture('npm', ['--version'], process.cwd());
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout.toString('utf8'), /^\d+\.\d+\.\d+/);
});

test('TC-1008 on Windows the gitleaks installer uses the tar of Windows when it is there, else the tar of PATH', () => {
  const asked: string[] = [];
  assert.equal(tarProgram('win32', { SystemRoot: 'D:\\Win' }, (path) => (asked.push(path), true)), 'D:\\Win\\System32\\tar.exe');
  assert.deepEqual(asked, ['D:\\Win\\System32\\tar.exe']);
  assert.equal(tarProgram('win32', {}, () => true), 'C:\\Windows\\System32\\tar.exe');
  assert.equal(tarProgram('win32', {}, () => false), 'tar');
  assert.equal(tarProgram('linux', {}, () => true), 'tar');
});

test('TC-1008 on a Windows without its own tar a failed unpack says what to do', () => {
  assert.match(tarHint('win32', 'tar'), /download gitleaks by hand/);
  assert.equal(tarHint('win32', 'C:\\Windows\\System32\\tar.exe'), '');
  assert.equal(tarHint('linux', 'tar'), '');
});

test('TC-1008 the gitleaks installer warns that gitleaks is not installed when tar fails', async (t) => {
  const root = await makeTree(t, { 'not-an-archive.tar.gz': 'text' });
  await assert.rejects(extractArchive(join(root, 'not-an-archive.tar.gz'), root, 'gitleaks'), /^Error: Warning: Cannot unpack .*not-an-archive\.tar\.gz, so gitleaks is not installed\. tar failed with code \d+/);
});
