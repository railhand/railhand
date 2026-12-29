import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The page `concepts.md` of the guide sends the reader to the list of the files of `markdown.dir`.

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const concepts = join(packageDir, '..', '..', 'core-engine', 'docs', 'guide', 'concepts.md');

test('TC-2310 the link of concepts.md for the file list of markdown.dir goes to the section that has the list', async () => {
  const sentence = (await readFile(concepts, 'utf8')).split('\n').find((line) => line.startsWith('`markdown.dir` is separate from `workDir`.'));
  assert.ok(sentence !== undefined);
  const link = /\[[^\]]*\]\(\.\.\/\.\.\/\.\.\/modules\/markdown\/(docs\/[\w-]+\.md)#files-and-data\) for the file list/.exec(sentence);
  assert.ok(link?.[1] !== undefined, sentence);
  const section = (await readFile(join(packageDir, link[1]), 'utf8')).split('\n## Files and data\n')[1]?.split('\n## ')[0] ?? '';
  for (const name of ['`BOARD.md`', '`ATTENTION.md`', '`inbox/`', '`stories/`', '`archive/`']) assert.ok(section.includes(name), name);
});
