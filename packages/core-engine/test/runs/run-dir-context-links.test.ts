import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { makeRunDir, writeContextFiles } from '../../src/runs/run-dir.ts';

const windows = process.platform === 'win32';

test('a context file that is a symlink is refused, and a folder copy skips symlinks and FIFOs', { skip: windows, timeout: 20_000 }, async (t) => {
  const root = await tempDir(t);
  const runDir = join(root, 'run');
  const secret = join(root, 'secret.txt');
  await writeFile(secret, 'TOKEN\n');
  await makeRunDir(runDir);
  await symlink(secret, join(root, 'link.md'));
  await assert.rejects(writeContextFiles(runDir, [{ name: 'link.md', from: join(root, 'link.md') }]), /not a regular file or folder/);
  const folder = join(root, 'folder');
  await mkdir(join(folder, 'sub'), { recursive: true });
  await writeFile(join(folder, 'ok.md'), 'ok\n');
  await writeFile(join(folder, 'sub', 'deep.md'), 'deep\n');
  await symlink(secret, join(folder, 'evil.md'));
  await symlink(root, join(folder, 'sub', 'evil-dir'));
  const made = await exec('mkfifo', [join(folder, 'pipe')], { env: { PATH: process.env.PATH ?? '' } });
  assert.equal(made.exitCode, 0);
  await writeContextFiles(runDir, [{ name: 'folder', from: folder }]);
  const copied = (await readdir(join(runDir, 'context', 'folder'), { recursive: true })).map(String).sort();
  assert.deepEqual(copied, ['ok.md', 'sub', 'sub/deep.md']);
});
