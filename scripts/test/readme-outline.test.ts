import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReadmeOutline } from '../lib/readme-outline.ts';
import { README_OUTLINE } from './helpers.ts';

const NAMES = ['Why this package exists', 'What it does', 'Install', 'Configure', 'Make changes', 'Check and build'];

function readme(...names: string[]): string {
  return ['# a', '', 'Summary.', ...names.flatMap((name) => [`## ${name}`, 'Text.'])].join('\n');
}

test('readme-outline accepts the six sections in order', () => {
  assert.deepEqual(checkReadmeOutline(README_OUTLINE), []);
});

test('readme-outline accepts other sections before, between and after the six', () => {
  const text = readme('Badges', NAMES[0] ?? '', 'Extra', ...NAMES.slice(1), 'Reference');
  assert.deepEqual(checkReadmeOutline(text), []);
});

test('readme-outline names each missing section', () => {
  const text = readme(NAMES[0] ?? '', NAMES[1] ?? '', NAMES[3] ?? '');
  assert.deepEqual(checkReadmeOutline(text), [
    'README.md misses the section "Install"',
    'README.md misses the section "Make changes"',
    'README.md misses the section "Check and build"',
  ]);
});

test('readme-outline reports a section that comes before an earlier one', () => {
  const text = readme('Install', ...NAMES.filter((name) => name !== 'Install'));
  assert.deepEqual(checkReadmeOutline(text), ['README.md has the section "Install" out of order']);
});

test('readme-outline does not report a missing section as out of order', () => {
  const text = readme(...NAMES.slice(2).filter((name) => name !== 'Configure'), NAMES[0] ?? '');
  assert.deepEqual(checkReadmeOutline(text), [
    'README.md misses the section "What it does"',
    'README.md has the section "Install" out of order',
    'README.md misses the section "Configure"',
    'README.md has the section "Make changes" out of order',
    'README.md has the section "Check and build" out of order',
  ]);
});

test('readme-outline ignores headings inside fenced code blocks', () => {
  const text = ['# a', '', '```md', ...NAMES.map((name) => `## ${name}`), '```', '', '~~~', '## Install', '~~~'].join('\n');
  assert.equal(checkReadmeOutline(text).length, 6);
});

test('readme-outline needs the exact heading text and level', () => {
  const text = readme(...NAMES.slice(0, 5)).concat('\n### Check and build\n## Check and build now\n');
  assert.deepEqual(checkReadmeOutline(text), ['README.md misses the section "Check and build"']);
});

test('readme-outline accepts trailing spaces and windows line ends', () => {
  const text = README_OUTLINE.replaceAll('\n', ' \r\n');
  assert.deepEqual(checkReadmeOutline(text), []);
});

test('readme-outline uses the first heading when a section is repeated', () => {
  const text = readme(...NAMES, 'Install');
  assert.deepEqual(checkReadmeOutline(text), []);
});
