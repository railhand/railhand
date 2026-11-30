import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir, testModuleContext } from '@railhand/core-testkit';
import { writeBytes, writeText, writeTextIfMissing } from '../src/files.ts';

test('writeBytes writes through ctx.fs, keeps the bytes of a text and leaves no temp file', async (t) => {
  const dir = await tempDir(t);
  const ctx = await testModuleContext();
  await writeBytes(ctx, join(dir, 'state.json'), 'a\r\nb');
  assert.equal(await readFile(join(dir, 'state.json'), 'utf8'), 'a\r\nb');
  assert.deepEqual(await readdir(dir), ['state.json']);
});

test('a write that fails at the rename gives the error and leaves no temp file', async (t) => {
  const dir = await tempDir(t);
  const ctx = await testModuleContext();
  await mkdir(join(dir, 'target'));
  await writeFile(join(dir, 'target', 'inside.txt'), 'x');
  await assert.rejects(writeBytes(ctx, join(dir, 'target'), 'x'));
  assert.deepEqual(await readdir(dir), ['target']);
});

test('writeText writes LF and skips a write of the same text', async (t) => {
  const dir = await tempDir(t);
  const ctx = await testModuleContext();
  const path = join(dir, 'a.md');
  assert.equal(await writeText(ctx, path, 'a\r\nb\r\n'), true);
  assert.equal(await readFile(path, 'utf8'), 'a\nb\n');
  assert.equal(await writeText(ctx, path, 'a\nb\n'), false);
});

test('writeTextIfMissing never changes an existing file, also when many writers race', async (t) => {
  const dir = await tempDir(t);
  const ctx = await testModuleContext();
  const path = join(dir, 'round.md');
  const results = await Promise.all(Array.from({ length: 12 }, (_unused, index) => writeTextIfMissing(ctx, path, `writer ${String(index)}\n`)));
  assert.equal(results.filter(Boolean).length, 1);
  const winner = await readFile(path, 'utf8');
  assert.equal(await writeTextIfMissing(ctx, path, 'later\n'), false);
  assert.equal(await readFile(path, 'utf8'), winner);
  assert.deepEqual(await readdir(dir), ['round.md']);
});
