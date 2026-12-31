import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripComments } from '../../src/gates/comments.ts';

const KB_128 = 128 * 1024;
/** Far above the time of one pass over 128 KB, and far below the time of a reader that reads the rest of the text again and again. */
const MAX_MS = 2000;

test('TC-446 a text full of openers without an end is read in one pass', () => {
  const inputs: [string, string][] = [
    ['a.test.ts', '/* '.repeat(KB_128 / 3)],
    ['a.kt', `${'/*'.repeat(KB_128 / 2)}*/`],
    ['a.test.ts', `"${'\\"'.repeat(KB_128 / 2)}`],
    ['test_a.py', `'${"\\'".repeat(KB_128 / 2)}`],
    ['a.test.ts', `\`${'\\`'.repeat(KB_128 / 2)}`],
    ['a.test.ts', `=/[${'/['.repeat(KB_128 / 2)}`],
  ];
  for (const [path, text] of inputs) {
    const start = performance.now();
    stripComments(path, text);
    const took = performance.now() - start;
    assert.ok(took < MAX_MS, `${path} ${text.slice(0, 6)}: ${took.toFixed(0)} ms`);
  }
});

test('TC-446 a literal or a comment without an end hides no later comment', () => {
  const cases: [string, string, string][] = [
    ['a.test.ts', "it's /* one */ x\n", "it's           x\n"],
    ['a.test.ts', '"\\"\\" /* one */ x\n', '"\\"\\"           x\n'],
    ['a.test.ts', '`\\` // one\nx\n', '`\\`       \nx\n'],
    ['a.test.ts', '=/[( /* one */ x\n', '=/[(           x\n'],
    ['a.rs', "fn f<'a>() /* one */ x\n", "fn f<'a>()           x\n"],
    // Kotlin allows a comment inside a comment, so the first opener has no end and the second one has.
    ['a.kt', '/* /* one */ x\n', '/*           x\n'],
    ['a.kt', '/* a /* b */ c */ x /* d */\n', '                  x        \n'],
    // Only Kotlin and Rust nest comments, so here the first `*/` ends the comment.
    ['a.java', '/* /*/ x\n', '       x\n'],
    ['test_a.py', '""" one\n""" x = "#" # two\n', '       \n    x = "#"      \n'],
  ];
  for (const [path, text, active] of cases) assert.equal(stripComments(path, text), active, JSON.stringify(text));
});
