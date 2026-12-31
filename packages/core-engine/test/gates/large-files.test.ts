import { test } from 'node:test';
import assert from 'node:assert/strict';
import { truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { collectDiff } from '../../src/gates/diff.ts';
import type { FileDiff } from '../../src/gates/diff.ts';
import { runGates } from '../../src/gates/runner.ts';
import type { CheckResult, GateInput, GateResult } from '../../src/gates/types.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const PLAN = { part: 1, touches: ['logs/', 'web/', 'package.json'], task: 't' };

function checkOf(result: GateResult, id: string): CheckResult | undefined {
  return result.checks.find((entry) => entry.id === id);
}

async function gate5(input: GateInput): Promise<GateResult> {
  return at(await runGates(input, gateDeps({ exec: new FakeExec().fn })), 0);
}

const sizes = (files: readonly FileDiff[]): unknown[] => files.map((file) => [file.path, file.addedCount, file.added.length, file.unread === true]);

test('TC-443 the lines of the large new files are kept only up to one limit for all of them', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, {
    // 99,999 lines, so only 1 line of the limit of 100,000 is left for the files after it.
    'logs/app.log': 'xxxxxxxxxxx\n'.repeat(99_999),
    'package.json': `{\n  "description": "${'x'.repeat(1_100_000)}",\n  "dependencies": {\n    "left-pad": "^1.3.0"\n  }\n}\n`,
    'web/big.test.ts': `// ${'x'.repeat(1_100_000)}\ntest('a', (t) => {\n  t.skip();\n});\n`,
  });
  const diff = await collectDiff(repo, 'main');
  assert.deepEqual(sizes(diff.files), [['logs/app.log', 99_999, 99_999, false], ['package.json', 6, 0, true], ['web/big.test.ts', 4, 0, true]]);
  const settings = { gates: { ...CoreConfigSchema.parse({}).gates, maxDiffLines: 200_000 }, maxFixRounds: 3 };
  const gate = await gate5(await gateInput(t, repo, { gates: [5], plan: PLAN, settings }));
  assert.equal(gate.status, 'NOT_VERIFIED', gate.reason);
  assert.equal(checkOf(gate, 'diff-size')?.status, 'PASSED');
  assert.equal(checkOf(gate, 'tests')?.status, 'NOT_VERIFIED');
  assert.match(checkOf(gate, 'tests')?.reason ?? '', /web\/big\.test\.ts/);
  assert.equal(checkOf(gate, 'licenses')?.status, 'NOT_VERIFIED');
  assert.equal(gate.addsDependency, true);
});

test('TC-443 a new file over the line limit or over 50 MB is counted and not kept', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'logs/app.log': 'x\n'.repeat(600_000), 'web/huge.test.ts': 't.skip();\n' });
  // NUL bytes up to one byte over 50 MB.
  await truncate(join(repo, 'web/huge.test.ts'), 50_000_001);
  const diff = await collectDiff(repo, 'main');
  assert.deepEqual(sizes(diff.files), [['logs/app.log', 600_000, 0, true], ['web/huge.test.ts', 2, 0, true]]);
  const gate = await gate5(await gateInput(t, repo, { gates: [5], plan: PLAN }));
  assert.equal(checkOf(gate, 'diff-size')?.status, 'FAILED', gate.reason);
  assert.equal(checkOf(gate, 'tests')?.status, 'NOT_VERIFIED', gate.reason);
  assert.equal(checkOf(gate, 'secrets')?.status, 'NOT_VERIFIED', gate.reason);
});

test('TC-445 a changed test file over 2 MB is not compared, so the test check is NOT_VERIFIED', async (t) => {
  const big = `// ${'x'.repeat(2_000_000)}\n`;
  const repo = await makeRepo(t, { 'web/a.test.ts': `test('a', () => {});\n${big}`, 'web/b.test.ts': "test('b', () => {});\n" });
  await writeFiles(repo, { 'web/a.test.ts': `/*\ntest('a', () => {});\n*/\n${big}`, 'web/b.test.ts': "test('b', () => {});\n// more\n" });
  const gate = await gate5(await gateInput(t, repo, { gates: [5], plan: PLAN }));
  assert.equal(checkOf(gate, 'tests')?.status, 'NOT_VERIFIED', gate.reason);
  assert.match(checkOf(gate, 'tests')?.reason ?? '', /web\/a\.test\.ts$/);
});

test('TC-445 the texts of the changed test files are read only up to 50 MB together', async (t) => {
  const names = Array.from({ length: 13 }, (_, index) => `web/f${String(index).padStart(2, '0')}.test.ts`);
  const filler = `// ${'x'.repeat(1_990_000)}\n`;
  const all = (text: string): Record<string, string> => Object.fromEntries(names.map((name) => [name, text]));
  const repo = await makeRepo(t, all(`test('a', () => {});\n${filler}`));
  await writeFiles(repo, all(`test('a', () => {});\n// more\n${filler}`));
  const gate = await gate5(await gateInput(t, repo, { gates: [5], plan: PLAN }));
  assert.equal(checkOf(gate, 'tests')?.status, 'NOT_VERIFIED', gate.reason);
  assert.match(checkOf(gate, 'tests')?.reason ?? '', /: web\/f12\.test\.ts$/);
});
