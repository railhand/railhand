import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globMatch, matchesAny } from '../../src/gates/glob.ts';
import { parseDiff } from '../../src/gates/diff.ts';
import { at } from './helpers.ts';

test('glob: star, double star, braces and root files', () => {
  assert.equal(globMatch('**/*.kt', 'A.kt'), true);
  assert.equal(globMatch('**/*.kt', 'src/a/B.kt'), true);
  assert.equal(globMatch('**/*.kt', 'README.md'), false);
  assert.equal(globMatch('src/*.kt', 'src/a/B.kt'), false);
  assert.equal(globMatch('**/*.{ts,tsx}', 'x/y.tsx'), true);
  assert.equal(globMatch('.github/**', '.github/workflows/ci.yml'), true);
  assert.equal(globMatch('docs/', 'docs/a/b.md'), true);
  assert.equal(globMatch('a?c.txt', 'abc.txt'), true);
  assert.equal(globMatch('a.b', 'aXb'), false);
  assert.equal(matchesAny(['x/**', '*.md'], 'README.md'), true);
  assert.equal(matchesAny([], 'README.md'), false);
});

const DIFF = [
  'diff --git a/src/A.kt b/src/A.kt',
  'index 111..222 100644',
  '--- a/src/A.kt',
  '+++ b/src/A.kt',
  '@@ -3,2 +3,3 @@ class A',
  '-old one',
  '-old two',
  '+new one',
  '+new two',
  '+new three',
  '@@ -20,0 +21 @@',
  '+tail',
  'diff --git a/src/Gone.kt b/src/Gone.kt',
  'deleted file mode 100644',
  '--- a/src/Gone.kt',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-x',
  '-y',
  'diff --git a/src/New.kt b/src/New.kt',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/New.kt',
  '@@ -0,0 +1 @@',
  '+val a = 1',
  'diff --git a/img.png b/img.png',
  'Binary files a/img.png and b/img.png differ',
  'diff --git a/old.txt b/new.txt',
  'similarity index 100%',
  'rename from old.txt',
  'rename to new.txt',
  '',
].join('\n');

test('TC-413 a glob from an agent with many double stars or braces ends fast, and a brace bomb matches every path', () => {
  const path = Array.from({ length: 30 }, (_unused, index) => `d${String(index)}`).join('/') + '/x.kt';
  const started = performance.now();
  assert.equal(globMatch(`${'**/'.repeat(14)}nothing.kt`, path), false);
  assert.equal(globMatch(`${'**/a'.repeat(14)}/nothing.kt`, path), false);
  assert.equal(globMatch('{a,b}'.repeat(18), 'zzz'), true);
  assert.ok(performance.now() - started < 200, 'the matcher must not backtrack');
});

test('glob: a double star between folders matches zero or more folders and a lone star stays in one folder', () => {
  assert.equal(globMatch('a/**/b.kt', 'a/b.kt'), true);
  assert.equal(globMatch('a/**/b.kt', 'a/x/y/b.kt'), true);
  assert.equal(globMatch('a/**/b.kt', 'ab.kt'), false);
  assert.equal(globMatch('a/*/b.kt', 'a/x/y/b.kt'), false);
  assert.equal(globMatch('a/**', 'a/'), true);
  assert.equal(globMatch('*.kt', 'a/B.kt'), false);
  assert.equal(globMatch('./src/**/*.kt', 'src/B.kt'), true);
  assert.equal(globMatch('a.b+c', 'a.b+c'), true);
});

test('diff parser reads files, status, added and removed lines with numbers', () => {
  const files = parseDiff(DIFF);
  assert.deepEqual(
    files.map((file) => [file.path, file.status, file.addedCount, file.removedCount]),
    [
      ['src/A.kt', 'modified', 4, 2],
      ['src/Gone.kt', 'deleted', 0, 2],
      ['src/New.kt', 'added', 1, 0],
      ['img.png', 'modified', 0, 0],
      ['new.txt', 'renamed', 0, 0],
    ],
  );
  const first = at(files, 0);
  assert.deepEqual(first.added.map((line) => line.line), [3, 4, 5, 21]);
  assert.equal(at(first.added, 0).text, 'new one');
  assert.deepEqual(first.removed.map((line) => line.line), [3, 4]);
  assert.equal(at(files, 3).binary, true);
  assert.equal(at(files, 4).oldPath, 'old.txt');
});

test('diff parser gives an empty list for an empty text', () => {
  assert.deepEqual(parseDiff(''), []);
});

test('glob: a pattern with one star compares its start and its end and stays in one folder', () => {
  assert.equal(globMatch('detekt*.yml', 'detekt-base.yml'), true);
  assert.equal(globMatch('detekt*.yml', 'detekt.yml'), true);
  assert.equal(globMatch('detekt*.yml', 'detekt/base.yml'), false);
  assert.equal(globMatch('.ktlint*', '.ktlint'), true);
  assert.equal(globMatch('ab*ab', 'ab'), false);
  assert.equal(globMatch('src/*/b.kt', 'src/x/b.kt'), true);
  assert.equal(globMatch('src/*/b.kt', 'src/x/y/b.kt'), false);
  assert.equal(globMatch('a?*.kt', 'ab-long.kt'), true);
});
