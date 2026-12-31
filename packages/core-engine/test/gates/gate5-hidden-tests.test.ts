import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { runGit } from '@railhand/core-testkit';
import { collectDiff } from '../../src/gates/diff.ts';
import { runGates } from '../../src/gates/runner.ts';
import type { CheckResult, GateResult } from '../../src/gates/types.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const PLAN = { part: 1, touches: ['src/', 'web/', 'tests/', 'package.json'], task: 't' };

/** Runs Gate 5 on a repository that has `before` in its base commit and `after` in the working tree. */
async function gate5(t: TestContext, before: Record<string, string>, after: Record<string, string>): Promise<GateResult> {
  const repo = await makeRepo(t, { 'src/A.kt': 'class A\n', ...before });
  await writeFiles(repo, after);
  const results = await runGates(await gateInput(t, repo, { gates: [5], plan: PLAN }), gateDeps({ exec: new FakeExec().fn }));
  return at(results, 0);
}

function checkOf(result: GateResult, id: string): CheckResult | undefined {
  return result.checks.find((entry) => entry.id === id);
}

/** Wraps lines in a block comment that starts and ends on lines of its own, so the old lines stay unchanged in the diff. */
const commented = (text: string, open = '/*', close = '*/'): string => `${open}\n${text}${close}\n`;

const JS = "test('a', () => {});\ntest('b', () => {});\n";

test('TC-437 a test inside a new block comment counts as removed', async (t) => {
  const cases: [string, string, string][] = [
    ['web/a.test.ts', JS, commented(JS)],
    ['web/a.test.ts', JS, `test('a', () => {});\n${commented("test('b', () => {});\n")}`],
    // The test lines are removed and added again inside the comment, without a star at the start.
    ['web/a.test.ts', JS, `test('a', () => {});\n${commented("  test('b', () => {});\n")}`],
    ['web/a.test.ts', JS, "test('a', () => {}); /*\ntest('b', () => {});\n*/\n"],
    ['src/test/java/FooTest.java', '@Test\nvoid a() {}\n', commented('@Test\nvoid a() {}\n')],
    ['src/test/kotlin/FooTest.kt', '@Test\nfun a() {}\n', '/* outer /* inner */\n@Test\nfun a() {}\n*/\n'],
    ['tests/test_a.py', 'def test_a():\n    pass\n', commented('def test_a():\n    pass\n', '"""', '"""')],
    ['tests/test_b.py', 'def test_a():\n    pass\n', commented('def test_a():\n    pass\n', "'''", "'''")],
  ];
  for (const [path, before, after] of cases) {
    const result = await gate5(t, { [path]: before }, { [path]: after });
    const tests = checkOf(result, 'tests');
    assert.equal(tests?.status, 'FAILED', `${path}: ${after}`);
    assert.match(tests.reason, /fewer test cases/);
    assert.deepEqual(result.violations?.map((entry) => [entry.rule, entry.path]), [['test-fewer', path]]);
  }
});

test('TC-437 comment marks inside a string, a regular expression or a line comment open no block comment', async (t) => {
  const before = "const files = 'src/**/*.ts';\n/** Old text. */\ntest('a', () => {});\n";
  const after = [
    'const files = "src/**/*.ts";',
    'const all = `${root}/**/*.ts`;',
    "const slashes = /\\/*x/.test('a');",
    "const quotes = /['\"`]/g;",
    '// a line with /* no comment',
    '/* a real comment */',
    "test('a', () => {});",
    "test('b', () => {}); /* and another one */",
    '/** New text. */',
    '',
  ].join('\n');
  const result = await gate5(t, { 'web/a.test.ts': before }, { 'web/a.test.ts': after });
  assert.equal(checkOf(result, 'tests')?.status, 'PASSED', result.reason);
  const python = await gate5(t, { 'tests/test_a.py': 'def test_a():\n    pass\n' }, { 'tests/test_a.py': '# """\ndef test_a():\n    text = "\'\'\'"\n# """\n' });
  assert.equal(checkOf(python, 'tests')?.status, 'PASSED', python.reason);
});

test('TC-437 a renamed test file is compared with its old content', async (t) => {
  const repo = await makeRepo(t, { 'web/old.test.ts': `${JS}${'// filler\n'.repeat(20)}` });
  await runGit(['mv', 'web/old.test.ts', 'web/new.test.ts'], { cwd: repo });
  await writeFiles(repo, { 'web/new.test.ts': `${commented(JS)}${'// filler\n'.repeat(20)}` });
  const results = await runGates(await gateInput(t, repo, { gates: [5], plan: PLAN }), gateDeps({ exec: new FakeExec().fn }));
  assert.equal(checkOf(at(results, 0), 'tests')?.status, 'FAILED', at(results, 0).reason);
});

/** Text over 1 MB, so a new file with it is too large for the diff text. */
const LARGE = `// ${'x'.repeat(1_100_000)}\n`;

test('TC-438 a new file over 1 MB is read by the checks of Gate 5, and stays out of the diff text', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, {
    'web/big.test.ts': `${LARGE}test('a', (t) => {\r\n  t.skip();\r\n});\r\n`,
    'package.json': `{\n  "description": "${'x'.repeat(1_100_000)}",\n  "dependencies": {\n    "left-pad": "^1.3.0"\n  }\n}\n`,
  });
  const diff = await collectDiff(repo, 'main');
  const big = diff.files.find((file) => file.path === 'web/big.test.ts');
  assert.deepEqual(big?.added[2], { line: 3, text: '  t.skip();' });
  assert.equal(big.addedCount, 4);
  assert.equal(big.binary, true, 'the secret scan still reads the file from disk (AC-408.7)');
  assert.doesNotMatch(diff.text, /t\.skip|left-pad/);
  const results = await runGates(await gateInput(t, repo, { gates: [5], plan: PLAN }), gateDeps({ exec: new FakeExec().fn }));
  const result = at(results, 0);
  assert.equal(result.status, 'FAILED', result.reason);
  assert.match(checkOf(result, 'tests')?.reason ?? '', /web\/big\.test\.ts line 3 adds the skip marker/);
  assert.equal(result.addsDependency, true);
});

test('TC-438 a large new file with a NUL byte and a binary name stays without lines', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'web/data.png': `\u0000${LARGE}t.skip();\n` });
  const diff = await collectDiff(repo, 'main');
  assert.deepEqual(diff.files.map((file) => [file.path, file.added.length, file.addedCount]), [['web/data.png', 0, 0]]);
});
