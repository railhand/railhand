import assert from 'node:assert/strict';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixture, put, read } from './helpers.ts';

test('TC-1101 the first start creates README, templates and folders', async (t) => {
  const fixture = await makeFixture(t);
  for (const rel of ['README.md', 'templates/story.md', 'templates/bug.md', 'templates/review.md']) {
    assert.ok((await stat(join(fixture.dir, rel))).isFile(), rel);
  }
  for (const rel of ['inbox', 'stories', 'archive']) assert.ok((await stat(join(fixture.dir, rel))).isDirectory(), rel);
  assert.match(await read(fixture.dir, 'templates/story.md'), /status: draft/);
});

test('TC-1101 an existing README.md is not changed and no file is overwritten', async (t) => {
  const fixture = await makeFixture(t);
  await writeFile(join(fixture.dir, 'README.md'), 'my own text\n');
  await writeFile(join(fixture.dir, 'templates/story.md'), 'my template\n');
  const second = await makeFixture(t, { dir: fixture.dir });
  assert.equal(await read(second.dir, 'README.md'), 'my own text\n');
  assert.equal(await read(second.dir, 'templates/story.md'), 'my template\n');
});

test('TC-1101 a dir with an edited README.md only and nothing else keeps the README', async (t) => {
  const first = await makeFixture(t);
  const dir = await (await import('@railhand/core-testkit')).tempDir(t);
  await put(dir, 'README.md', 'edited\n');
  const second = await makeFixture(t, { dir });
  assert.equal(await read(second.dir, 'README.md'), 'edited\n');
  assert.ok((await stat(join(second.dir, 'inbox'))).isDirectory());
  assert.ok(first.dir.length > 0);
});
