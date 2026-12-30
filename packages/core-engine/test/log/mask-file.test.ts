import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { maskFile } from '../../src/log/mask-file.ts';
import { Masker } from '../../src/log/mask.ts';

const MULTI_LINE = '-----BEGIN KEY-----\nAAAA1111\nBBBB2222\n-----END KEY-----';

/** Every kind of text that the mask hides, and lines where a cut between two parts is hard to place. */
const TEXT = [
  'plain line with Zürich and 😀😀😀',
  'the key is supersecretvalue, supersecretvaluesupersecretvalue.',
  '{"token":"ghp_abcdef123456","mail":"jdoe@example.com"}',
  'Authorization: Bearer abc.def-ghi and Basic dXNlcjpwdw==',
  `pem: ${MULTI_LINE} end`,
  'github_pat_11AAAA_bbbb,sk-ant-abc_def;xoxb-1234-abcd',
  'eyJhbGciOiJ.eyJzdWIiOiIx.c2ln',
  `${'x'.repeat(200)} jdoe@example.com Bearer ${'y'.repeat(100)} supersecretvalue`,
  '',
].join('\n');

function makeMasker(): Masker {
  const masker = new Masker();
  masker.register('supersecretvalue');
  masker.register(MULTI_LINE);
  return masker;
}

async function maskedFile(t: TestContext, text: string, partBytes?: number): Promise<string> {
  const dir = await tempDir(t);
  const file = join(dir, 'agent.log');
  await writeFile(file, text);
  await maskFile(file, makeMasker(), partBytes);
  assert.deepEqual(await readdir(dir), ['agent.log'], 'no temp file is left');
  return readFile(file, 'utf8');
}

test('TC-814 a file gets the same result as the mask of its whole text', async (t) => {
  const result = await maskedFile(t, TEXT);
  assert.equal(result, makeMasker().mask(TEXT));
  assert.doesNotMatch(result, /supersecretvalue|AAAA1111|ghp_abc|jdoe@|dXNlcj/);
});

test('TC-868 a secret on the border of two parts of a file is masked, for every part size', async (t) => {
  const expected = makeMasker().mask(TEXT);
  for (let size = 1; size <= 90; size += 1) assert.equal(await maskedFile(t, TEXT, size), expected, `part size ${String(size)}`);
});

test('TC-814 a file with nothing to hide is not replaced, and an empty file stays empty', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'agent.log');
  await writeFile(file, 'nothing to hide\n'.repeat(100));
  const before = await stat(file);
  await maskFile(file, makeMasker(), 64);
  const after = await stat(file);
  assert.deepEqual([after.ino, after.mtimeMs], [before.ino, before.mtimeMs]);
  assert.deepEqual(await readdir(dir), ['agent.log']);
  assert.equal(await maskedFile(t, ''), '');
});
