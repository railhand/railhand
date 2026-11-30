import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBlockedWords } from '../blocked-words.ts';
import { makeTree } from './helpers.ts';

test('blocked-words is skipped without the secret', async (t) => {
  const root = await makeTree(t, { 'a.txt': 'hello' });
  const result = await checkBlockedWords(root, {});
  assert.deepEqual(result.findings, []);
  assert.match(result.note ?? '', /skipped/);
});

test('blocked-words fails without the secret when it is required', async (t) => {
  const root = await makeTree(t, { 'a.txt': 'hello' });
  const result = await checkBlockedWords(root, { BLOCKED_WORDS_REQUIRED: 'true' });
  assert.equal(result.findings.length, 1);
  assert.match(result.findings[0] ?? '', /BLOCKED_WORDS/);
});

test('blocked-words prints path and line but never the word', async (t) => {
  const root = await makeTree(t, {
    'docs/a.md': 'line one\nthis has Secretcorp inside\nline three',
    'src/b.ts': 'const ok = 1;\n',
  });
  const result = await checkBlockedWords(root, { BLOCKED_WORDS: 'secretcorp' });
  assert.deepEqual(result.findings, ['docs/a.md:2']);
  assert.ok(!result.findings.join('\n').toLowerCase().includes('secretcorp'));
});

test('blocked-words accepts commas and new lines in the list and ignores empty entries', async (t) => {
  const root = await makeTree(t, { 'a.txt': 'alpha\nbeta\ngamma' });
  const result = await checkBlockedWords(root, { BLOCKED_WORDS: 'alpha, ,\nGAMMA\n' });
  assert.deepEqual(result.findings, ['a.txt:1', 'a.txt:3']);
});

test('blocked-words skips binary files and node_modules', async (t) => {
  const root = await makeTree(t, {
    'node_modules/x/index.js': 'badword',
    'image.bin': 'badword\u0000binary',
    'ok.txt': 'fine',
  });
  const result = await checkBlockedWords(root, { BLOCKED_WORDS: 'badword' });
  assert.deepEqual(result.findings, []);
});

test('blocked-words also checks file names and never prints a file name that has the word', async (t) => {
  const root = await makeTree(t, { 'a-clean.md': 'text', 'docs/badword-notes.md': 'text\nbadword inside', 'other.md': 'badword' });
  const result = await checkBlockedWords(root, { BLOCKED_WORDS: 'badword' });
  assert.deepEqual(result.findings, ['<name with a blocked word, file 2>:0', '<name with a blocked word, file 2>:2', 'other.md:1']);
  assert.ok(!result.findings.join('\n').toLowerCase().includes('badword-notes'));
});

test('blocked-words reports an empty list as skipped', async (t) => {
  const root = await makeTree(t, { 'a.txt': 'x' });
  const result = await checkBlockedWords(root, { BLOCKED_WORDS: ' , \n' });
  assert.match(result.note ?? '', /skipped/);
});
