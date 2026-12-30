import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { keepCopy } from '../harness/keep-copy.ts';

test('keepCopy puts a folder back as it was, also its read-only files, and removes new files', async (t) => {
  const folder = join(await tempDir(t), 'env');
  const blob = join(folder, 'objects', 'blob');
  await mkdir(join(folder, 'objects'), { recursive: true });
  // Git writes its objects as read-only files.
  await writeFile(blob, 'object');
  await chmod(blob, 0o444);
  await writeFile(join(folder, 'state.json'), 'before');
  const restore = await keepCopy(t, folder);
  for (let round = 1; round <= 2; round += 1) {
    await writeFile(join(folder, 'state.json'), 'after');
    await writeFile(join(folder, 'new.txt'), 'new');
    await restore();
    assert.deepEqual((await readdir(folder)).sort(), ['objects', 'state.json'], `round ${String(round)}`);
    assert.equal(await readFile(join(folder, 'state.json'), 'utf8'), 'before');
    assert.equal(await readFile(blob, 'utf8'), 'object');
    assert.equal((await stat(blob)).mode & 0o222, 0, 'the object is still read-only');
  }
});
