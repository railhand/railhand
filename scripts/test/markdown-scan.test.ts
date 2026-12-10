import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanMarkdown, sentencesOf } from '../lib/markdown-scan.ts';

const SAMPLE = [
  '# Title',
  '',
  'Intro with `inline;code` and a [link](a.md#top "a title") and ![image](pic.png).',
  '',
  '## Second',
  '- item with [web](https://example.com/x) and [mail](mailto:a@b.c)',
  '1. numbered [anchor](#here)',
  '> quote text',
  '',
  '```mermaid',
  '## not a heading',
  '[x](inside.md)',
  '```',
  '',
  '~~~text',
  'tilde block',
  '~~~',
  '',
  '| a | b |',
  '|---|---|',
  '| [t](table.md) | c; d |',
  '',
  '<!-- one line comment; with semicolon -->',
  '<!--',
  'multi line; comment',
  '-->',
  'After the comments.',
  '',
  '### Third',
].join('\n');

test('TC-2303 the scanner finds headings outside code fences with their level and line', () => {
  const doc = scanMarkdown(SAMPLE);
  assert.deepEqual(doc.headings, [
    { level: 1, text: 'Title', line: 1 },
    { level: 2, text: 'Second', line: 5 },
    { level: 3, text: 'Third', line: 29 },
  ]);
});

test('TC-2304 the scanner finds fenced blocks with their language, line and body', () => {
  const doc = scanMarkdown(SAMPLE);
  assert.deepEqual(doc.fences, [
    { lang: 'mermaid', line: 10, body: ['## not a heading', '[x](inside.md)'] },
    { lang: 'text', line: 15, body: ['tilde block'] },
  ]);
});

test('TC-2303 the scanner lists relative links only, without fragments and titles, and skips code', () => {
  const doc = scanMarkdown(SAMPLE);
  assert.deepEqual(doc.links, [
    { target: 'a.md', line: 3 },
    { target: 'pic.png', line: 3 },
    { target: 'table.md', line: 21 },
  ]);
});

test('TC-2305 the scanner gives prose without code, tables, headings, comments and link syntax', () => {
  const doc = scanMarkdown(SAMPLE);
  const prose = doc.prose.filter((line) => line.text !== '').map((line) => [line.line, line.text]);
  assert.deepEqual(prose, [
    [3, 'Intro with and a link and image.'],
    [6, 'item with web and mail'],
    [7, 'numbered anchor'],
    [8, 'quote text'],
    [27, 'After the comments.'],
  ]);
  assert.deepEqual(doc.prose.filter((line) => line.start).map((line) => line.line), [6, 7]);
});

test('TC-2304 the scanner finds the line before a fence and an unclosed fence runs to the end', () => {
  const doc = scanMarkdown('Figure: a.\n\n```mermaid\nflowchart LR\n  A --> B\n');
  assert.equal(doc.previousLine(3), 'Figure: a.');
  assert.equal(doc.previousLine(1), undefined);
  assert.equal(doc.fences[0]?.body.length, 2);
  assert.equal(doc.lineCount, 5);
});

test('TC-2305 the sentences of a text are split at a full stop, a question mark and an exclamation mark', () => {
  assert.deepEqual(sentencesOf('One two. Three four five? Six! Seven'), ['One two.', 'Three four five?', 'Six!', 'Seven']);
  assert.deepEqual(sentencesOf('   '), []);
  assert.deepEqual(sentencesOf('Use e.g. a name.'), ['Use e.g. a name.']);
});
