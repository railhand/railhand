import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { fileLink } from './link-helpers.ts';
import type { MakeLink } from './link-helpers.ts';

/** A system that refuses file links with `code`, as Windows does without Developer Mode (`EPERM`). */
function refusing(code: string): MakeLink {
  return async (target, path, type) => {
    if (type === 'file') throw Object.assign(new Error(`symlink: ${code}`), { code });
    await symlink(target, path, type);
  };
}

async function prepare(dir: string): Promise<{ file: string; folder: string; path: string }> {
  const folder = join(dir, 'outside');
  await mkdir(folder);
  const file = join(folder, 'secret.txt');
  await writeFile(file, 'secret');
  return { file, folder, path: join(dir, 'link') };
}

test('TC-602 a test link points to the file when the system allows file links, also on Windows', async (t) => {
  const { file, folder, path } = await prepare(await tempDir(t));
  const made: (string | null | undefined)[] = [];
  await fileLink(file, folder, path, (target, at, type) => {
    made.push(type);
    // The real call needs a right on some Windows computers, so the double writes a plain copy there.
    return process.platform === 'win32' ? writeFile(at, 'secret') : symlink(target, at, type);
  });
  assert.deepEqual(made, ['file']);
  assert.equal(await readFile(path, 'utf8'), 'secret');
});

test('TC-602 a test link is a folder link only when the system refuses file links with EPERM', async (t) => {
  const { file, folder, path } = await prepare(await tempDir(t));
  await fileLink(file, folder, path, refusing('EPERM'));
  assert.ok((await lstat(path)).isSymbolicLink());
  assert.equal(resolve(await readlink(path)), resolve(folder));
});

test('TC-602 a test link gives every other error of the system to the test', async (t) => {
  const { file, folder, path } = await prepare(await tempDir(t));
  await assert.rejects(() => fileLink(file, folder, path, refusing('EACCES')), /EACCES/);
  await assert.rejects(() => lstat(path), /ENOENT/);
});
