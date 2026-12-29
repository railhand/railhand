import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { test } from 'node:test';
import { promptFiles, read } from './helpers.ts';

// The repair run also gets the problems of a content check, for example a knowledge file over its size limit (D-96).

test('TC-636 repair-result says how to solve a shape error and a content error', () => {
  const file = promptFiles().find((path) => basename(path, '.md') === 'repair-result');
  assert.ok(file !== undefined, 'the pack has the prompt repair-result');
  const text = read(file).replaceAll(/\s+/g, ' ');
  const phrases = [
    'For a shape error, fix the shape only',
    'For a content error, change only the text that the error is about',
    'When a file is over its size limit, make its text shorter',
    'Do not cut off the end of the text',
  ];
  assert.deepEqual(phrases.filter((phrase) => !text.includes(phrase)), []);
});
