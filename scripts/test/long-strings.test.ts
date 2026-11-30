import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLongStrings } from '../long-strings.ts';
import { makeTree } from './helpers.ts';

const long = (n: number): string => 'a'.repeat(n);

test('long-strings accepts a string of exactly 400 characters', async (t) => {
  const root = await makeTree(t, { 'packages/a/src/x.ts': `export const s = '${long(400)}';\n` });
  const result = await checkLongStrings(root, {});
  assert.deepEqual(result.findings, []);
});

test('long-strings finds string and template literals over 400 characters', async (t) => {
  const root = await makeTree(t, {
    'packages/a/src/x.ts': [
      'export const a = 1;',
      `export const s = "${long(401)}";`,
      `export const t = \`${long(402)}\`;`,
      `export const u = \`head \${a} ${long(401)}\`;`,
      `export const ok = \`head \${a} ${long(10)}\`;`,
      '',
    ].join('\n'),
  });
  const result = await checkLongStrings(root, {});
  assert.deepEqual(result.findings, [
    'packages/a/src/x.ts:2: string literal of 401 characters (limit 400)',
    'packages/a/src/x.ts:3: string literal of 402 characters (limit 400)',
    'packages/a/src/x.ts:4: string literal of 407 characters (limit 400)',
  ]);
});

test('long-strings ignores tests, declaration files, other folders and non-TypeScript files', async (t) => {
  const text = `export const s = '${long(500)}';\n`;
  const root = await makeTree(t, {
    'packages/a/test/x.test.ts': text,
    'packages/a/test/fixtures/y.ts': text,
    'packages/a/src/x.test.ts': text,
    'packages/a/src/x.d.ts': text,
    'packages/a/src/x.js': text,
    'scripts/z.ts': text,
    'fixtures/f.ts': text,
  });
  const result = await checkLongStrings(root, {});
  assert.deepEqual(result.findings, []);
});
