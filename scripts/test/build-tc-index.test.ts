import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildTcIndex, main } from '../build-tc-index.ts';
import { makeTree } from './helpers.ts';

const PLAN = `# Plan

## 3. Tasks

| ID | Task | Files | Covers | Depends on | Risk | Done when | Parallel |
|---|---|---|---|---|---|---|---|
| T-00 | Setup with TC-5 for the scrub script | root | NFR-02 | none | LOW | G-01 | |
| T-01 | Core | a | FR-1 to FR-3 | T-00 | LOW | G-01 | |
| T-02 | Tests | b | FR-4 (not TC-7) | T-01 | LOW | G-01 | [P] |
| T-09 | Other | d | TC-7 | T-02 | LOW | G-01 | |
| T-03 | Late | c | FR-5, TC-7 | T-09 | LOW | G-03, TC-20 to TC-21 | |
`;

const STRATEGY = `# Test strategy

**\`manual\`:** TC-20, TC-21 to TC-22. **\`ci-job\`:** TC-6 (job \`x\`).

## 4. End-to-end test cases

| ID | Level | Given | When | Then |
|---|---|---|---|---|
| TC-20 | manual | a | b | c |
| TC-21 | manual | a | b | c |
| TC-22 | manual | a | b | c |
`;

const NOTE_A = `# a

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1 | AC-1.1 | x | y | z |
| TC-2 | AC-1.1 | x | y | z |
| TC-3 | AC-1.1 | x | y | z |
| TC-4 | AC-2.1 | x | y | z |
| TC-5 | AC-2.1 | x | y | z |
| TC-6 | AC-3.1 | x | y | z |
| TC-7 | AC-3.1 | x | y | z |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1 | TC-1 to TC-2, G-01 for AC-1.2 | T-01 |
| FR-2 | TC-3 (T-01), TC-4 (T-02, T-03) | T-01, T-02 |
| FR-3 | TC-1, TC-3 (AC-1.3) | T-03 |
| FR-4 | TC-5 (T-00, \`scripts/x.ts\`, which tasks run) | T-00, T-02 |
| FR-5 | TC-6 | T-09 |
`;

const NOTE_B = `# b

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-11 | AC-1.1 | x | y | z |
| TC-12 | AC-1.1 | x | y | z |
| TC-13 | AC-1.1 | x | y | z |
| TC-14 | AC-1.1 | x | y | z |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-11 | TC-11, TC-12 (T-01), TC-13 | T-01, T-02 |
| FR-12 | TC-14, TC-4 (AC-9.9), TC-20 to TC-21 | T-01, T-05 |
`;

const TREE = {
  'plan.md': PLAN,
  'test-strategy.md': STRATEGY,
  'packages/a.md': NOTE_A,
  'packages/b.md': NOTE_B,
};

test('build-tc-index reads the first column of test case tables only', async (t) => {
  const root = await makeTree(t, { ...TREE, 'README.md': '| Decision | TC-001 is an example |\n' });
  const { index } = await buildTcIndex(root);
  assert.deepEqual(Object.keys(index.tests), [
    'TC-1', 'TC-2', 'TC-3', 'TC-4', 'TC-5', 'TC-6', 'TC-7',
    'TC-11', 'TC-12', 'TC-13', 'TC-14', 'TC-20', 'TC-21', 'TC-22',
  ]);
});

test('build-tc-index expands ranges and uses the task column', async (t) => {
  const root = await makeTree(t, TREE);
  const { index } = await buildTcIndex(root);
  assert.deepEqual(index.tests['TC-1'], ['T-01', 'T-03']);
  assert.deepEqual(index.tests['TC-2'], ['T-01']);
});

test('build-tc-index attaches a task note to the entries before it and ignores notes without tasks', async (t) => {
  const root = await makeTree(t, TREE);
  const { index } = await buildTcIndex(root);
  assert.deepEqual(index.tests['TC-3'], ['T-01', 'T-03']);
  assert.deepEqual(index.tests['TC-4'], ['T-02', 'T-03']);
  assert.deepEqual(index.tests['TC-5'], ['T-00']);
  assert.deepEqual(index.tests['TC-11'], ['T-01']);
  assert.deepEqual(index.tests['TC-12'], ['T-01']);
});

test('build-tc-index gives trailing entries the row tasks that no note used', async (t) => {
  const root = await makeTree(t, TREE);
  const { index } = await buildTcIndex(root);
  assert.deepEqual(index.tests['TC-13'], ['T-02']);
});

test('build-tc-index adds plan tasks, honors "not" and keeps the plan order', async (t) => {
  const root = await makeTree(t, TREE);
  const { index } = await buildTcIndex(root);
  assert.deepEqual(index.tests['TC-7'], ['T-09', 'T-03']);
  assert.deepEqual(index.tests['TC-20'], ['T-03']);
  assert.deepEqual(index.tests['TC-6'], ['T-09']);
});

test('build-tc-index treats a reference to another note as a cross reference', async (t) => {
  const root = await makeTree(t, TREE);
  const { index } = await buildTcIndex(root);
  assert.deepEqual(index.tests['TC-14'], ['T-01', 'T-05']);
  assert.deepEqual(index.tests['TC-4'], ['T-02', 'T-03']);
});

test('build-tc-index reads the manual and ci-job lists', async (t) => {
  const root = await makeTree(t, TREE);
  const { index } = await buildTcIndex(root);
  assert.deepEqual(index.manual, ['TC-20', 'TC-21', 'TC-22']);
  assert.deepEqual(index['ci-job'], ['TC-6']);
  assert.equal(index.schemaVersion, 1);
});

test('build-tc-index lists test cases without a task', async (t) => {
  const root = await makeTree(t, TREE);
  const result = await buildTcIndex(root);
  assert.deepEqual(result.unmapped, ['TC-22']);
});

test('build-tc-index main writes the file and --check detects a change', async (t) => {
  const root = await makeTree(t, TREE);
  const out = join(root, 'tc-index.json');
  const logs: string[] = [];
  assert.equal(await main(['--spec', root, '--out', out], (l) => logs.push(l)), 0);
  const written = JSON.parse(await readFile(out, 'utf8')) as { tests: Record<string, string[]> };
  assert.deepEqual(written.tests['TC-2'], ['T-01']);
  assert.equal(await main(['--check', '--spec', root, '--out', out], (l) => logs.push(l)), 0);
  await writeFile(out, '{}\n');
  assert.equal(await main(['--check', '--spec', root, '--out', out], (l) => logs.push(l)), 1);
  assert.match(logs.join('\n'), /out of date/);
});

test('build-tc-index main fails for a missing spec folder', async () => {
  const logs: string[] = [];
  assert.equal(await main(['--spec', '/definitely/missing/spec'], (l) => logs.push(l)), 2);
});
