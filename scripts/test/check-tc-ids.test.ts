import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTcIds } from '../check-tc-ids.ts';
import { makeTree } from './helpers.ts';

const INDEX = JSON.stringify({
  schemaVersion: 1,
  manual: ['TC-30'],
  'ci-job': ['TC-40'],
  tests: { 'TC-10': ['T-01'], 'TC-11': ['T-01', 'T-02'], 'TC-20': ['T-02'], 'TC-30': ['T-01'], 'TC-40': ['T-01'] },
});

function files(extra: Record<string, string>, done: unknown = ['T-00']): Record<string, string> {
  return {
    'docs/spec/tc-index.json': INDEX,
    'docs/tasks-done.json': JSON.stringify(done),
    ...extra,
  };
}

test('check-tc-ids passes when every required test case has a test', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': "import { test } from 'node:test';\ntest('TC-10 first', () => {});\ntest('TC-11 second', () => {});\n",
  }, ['T-00', 'T-01']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, []);
});

test('check-tc-ids fails for a test name with an unknown ID', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': "test('TC-99 unknown', () => {});\ndescribe('TC-98 suite', () => {});\n",
  }));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, [
    'packages/a/test/a.test.ts:1: unknown test case ID TC-99',
    'packages/a/test/a.test.ts:2: unknown test case ID TC-98',
  ]);
});

test('check-tc-ids fails when a test case of a done task has no test', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': "test('TC-10 first', () => {});\n",
  }, ['T-00', 'T-01']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, ['TC-11: no test with this ID (task T-01 is done)']);
});

test('check-tc-ids requires a test only from the first task of the list', async (t) => {
  const root = await makeTree(t, files({ 'packages/a/test/a.test.ts': 'export {};\n' }, ['T-00', 'T-02']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, ['TC-20: no test with this ID (task T-02 is done)']);
});

test('check-tc-ids does not require manual and ci-job test cases', async (t) => {
  const root = await makeTree(t, files({ 'packages/a/test/a.test.ts': "test('TC-10 a', () => {});\ntest('TC-11 b', () => {});\n" }, ['T-01']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, []);
});

test('check-tc-ids does not count skipped tests', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': [
      "test.skip('TC-10 skipped', () => {});",
      "test.todo('TC-11 todo');",
      "it('TC-10 option', { skip: true }, () => {});",
      '',
    ].join('\n'),
  }, ['T-01']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, [
    'TC-10: no test with this ID (task T-01 is done)',
    'TC-11: no test with this ID (task T-01 is done)',
  ]);
});

test('check-tc-ids does not count a test inside a skipped suite', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': [
      "describe.skip('suite', () => { test('TC-10 in a skipped suite', () => {}); });",
      "describe('suite', { skip: true }, () => { it('TC-11 in a skipped suite', () => {}); });",
      '',
    ].join('\n'),
  }, ['T-01']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, [
    'TC-10: no test with this ID (task T-01 is done)',
    'TC-11: no test with this ID (task T-01 is done)',
  ]);
});

test('check-tc-ids does not count a test with the short form of the skip or todo option', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': [
      'const skip = true;',
      "const todo = 'later';",
      "test('TC-10 short skip', { skip }, () => {});",
      "test('TC-11 short todo', { todo }, () => {});",
      '',
    ].join('\n'),
  }, ['T-01']));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, [
    'TC-10: no test with this ID (task T-01 is done)',
    'TC-11: no test with this ID (task T-01 is done)',
  ]);
});

test('check-tc-ids ignores IDs inside strings and non-literal names', async (t) => {
  const root = await makeTree(t, files({
    'packages/a/test/a.test.ts': [
      "const fixture = \"test('TC-77 inside a string', () => {})\";",
      'const dynamic = 1;',
      'test(`name ${dynamic}`, () => {});',
      'test(dynamic.toString(), () => {});',
      'test();',
      'helper(\'TC-78 not a test call\');',
      'obj.run(\'TC-79 not a test call either\');',
      '',
    ].join('\n'),
  }));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, []);
});

test('check-tc-ids skips fixture folders and accepts template names without substitutions', async (t) => {
  const root = await makeTree(t, files({
    'fixtures/repos/x/a.test.ts': "test('TC-99 inside a fixture repo', () => {});\n",
    'packages/a/test/a.test.ts': 'test(`TC-10 template`, () => {});\n',
  }));
  const result = await checkTcIds(root, {});
  assert.deepEqual(result.findings, []);
});

test('check-tc-ids checks the tasks-done file', async (t) => {
  const bad = await makeTree(t, files({}, ['T-00', 'T-00', 'x1']));
  assert.deepEqual((await checkTcIds(bad, {})).findings, [
    'docs/tasks-done.json: duplicate entry "T-00"',
    'docs/tasks-done.json: entry "x1" is not a task ID like T-00',
  ]);
  const notArray = await makeTree(t, files({}, { done: [] }));
  assert.deepEqual((await checkTcIds(notArray, {})).findings, ['docs/tasks-done.json: must be an array of task IDs']);
});

test('check-tc-ids reports missing or invalid input files', async (t) => {
  const root = await makeTree(t, { 'docs/tasks-done.json': 'not json' });
  const result = await checkTcIds(root, {});
  assert.equal(result.findings.length, 2);
  assert.match(result.findings.join('\n'), /tc-index\.json: cannot read/);
  assert.match(result.findings.join('\n'), /tasks-done\.json: cannot read/);
});
