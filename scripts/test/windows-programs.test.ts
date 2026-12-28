import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tarProgram } from '../install-gitleaks.ts';
import { runCapture } from '../lib/run.ts';

test('TC-1008 the script runner starts npm, which is a .cmd file on Windows', async () => {
  const result = await runCapture('npm', ['--version'], process.cwd());
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout.toString('utf8'), /^\d+\.\d+\.\d+/);
});

test('TC-1008 on Windows the gitleaks installer uses the tar of the system, because the tar of Git cannot read a zip', () => {
  assert.equal(tarProgram('win32', { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\tar.exe');
  assert.equal(tarProgram('win32', {}), 'C:\\Windows\\System32\\tar.exe');
  assert.equal(tarProgram('linux', {}), 'tar');
});
