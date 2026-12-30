import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { buildInventory, inputsHashOf, matchCategory } from '../../src/knowledge/inventory.ts';
import { loadKnownFiles, mergeKnownFiles, parseKnownFiles } from '../../src/knowledge/known-files.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

function memory(files: Record<string, string>): (path: string) => Promise<Buffer> {
  return (path) => {
    const text = files[path];
    return text === undefined ? Promise.reject(new Error(`no file ${path}`)) : Promise.resolve(Buffer.from(text));
  };
}

test('TC-503 the inventory lists three input files with hashes and counts the extensions', async () => {
  const content = { 'pom.xml': '<project/>', 'README.md': '# Demo', 'src/A.kt': 'class A', '.editorconfig': 'root = true' };
  const patterns = await loadKnownFiles();
  const inventory = await buildInventory(Object.keys(content), memory(content), patterns, 'abc123');
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.sourceCommit, 'abc123');
  assert.deepEqual(inventory.inputs.map((input) => input.path).sort(), ['.editorconfig', 'README.md', 'pom.xml']);
  assert.equal(inventory.inputs.find((input) => input.path === 'pom.xml')?.sha256, sha('<project/>'));
  assert.equal(inventory.extensions.kt, 1);
  assert.equal(inventory.extensions.xml, 1);
});

test('TC-504 an extra known-files file adds a pattern without a code change', async (t) => {
  const dir = await tempDir(t);
  const extra = join(dir, 'extra.yaml');
  await writeFile(extra, 'schemaVersion: 1\ncategories:\n  build: ["*.bazel"]\n');
  const content = { 'BUILD.bazel': 'cc_binary()', 'src/A.kt': 'class A' };
  const plain = await buildInventory(Object.keys(content), memory(content), await loadKnownFiles());
  assert.deepEqual(plain.inputs, []);
  const withExtra = await buildInventory(Object.keys(content), memory(content), await loadKnownFiles(extra));
  assert.deepEqual(withExtra.inputs.map((input) => input.path), ['BUILD.bazel']);
});

test('TC-503 patterns without a slash match at any depth and patterns with a slash match the path', () => {
  const patterns = parseKnownFiles('schemaVersion: 1\ncategories:\n  ci: [".github/workflows/*.yml"]\n  build: [pom.xml]\n');
  assert.equal(matchCategory('services/api/pom.xml', patterns), 'build');
  assert.equal(matchCategory('.github/workflows/ci.yml', patterns), 'ci');
  assert.equal(matchCategory('other/.github/workflows/ci.yml', patterns), undefined);
  assert.equal(matchCategory('.github/workflows/sub/ci.yml', patterns), undefined);
});

test('TC-504 an unknown category or key in a known-files file is refused', () => {
  assert.throws(() => parseKnownFiles('schemaVersion: 1\ncategories:\n  magic: ["*.x"]\n'));
  assert.throws(() => parseKnownFiles('schemaVersion: 2\ncategories: {}\n'));
  const merged = mergeKnownFiles(parseKnownFiles('schemaVersion: 1\ncategories:\n  build: [a]\n'), parseKnownFiles('schemaVersion: 1\ncategories:\n  build: [b]\n'));
  assert.deepEqual(merged.categories.build, ['a', 'b']);
});

test('TC-512 the inputs hash depends on the chosen categories and on each file hash', async () => {
  const patterns = await loadKnownFiles();
  const first = await buildInventory(['pom.xml', 'README.md'], memory({ 'pom.xml': 'a', 'README.md': 'x' }), patterns);
  const second = await buildInventory(['pom.xml', 'README.md'], memory({ 'pom.xml': 'b', 'README.md': 'x' }), patterns);
  assert.notEqual(inputsHashOf(first, ['build']), inputsHashOf(second, ['build']));
  assert.equal(inputsHashOf(first, ['markdown']), inputsHashOf(second, ['markdown']));
});

test('TC-503 a file that cannot be read is left out of the inputs', async () => {
  const patterns = await loadKnownFiles();
  const inventory = await buildInventory(['pom.xml'], () => Promise.reject(new Error('gone')), patterns);
  assert.deepEqual(inventory.inputs, []);
});

test('TC-504 an extra pattern with ** and a folder follows the folder boundary of the glob engine of the gates', () => {
  const patterns = parseKnownFiles('schemaVersion: 1\ncategories:\n  build: ["**/pom.xml", ".claude/**/*.md"]\n');
  assert.equal(matchCategory('pom.xml', patterns), 'build');
  assert.equal(matchCategory('a/b/pom.xml', patterns), 'build');
  assert.equal(matchCategory('a/not-pom.xml', patterns), undefined);
  assert.equal(matchCategory('.claude/agents/x.md', patterns), 'build');
  assert.equal(matchCategory('.claude/x.md', patterns), 'build');
});

test('TC-503 the inventory of 20,000 files that match no pattern is fast, so it does not block the process', async () => {
  const files = Array.from({ length: 20_000 }, (_unused, index) => `src/main/kotlin/com/yourcompany/service${String(index % 100)}/PricingService${String(index)}.kt`);
  const patterns = await loadKnownFiles();
  const started = performance.now();
  const inventory = await buildInventory(files, memory({}), patterns);
  const took = performance.now() - started;
  assert.deepEqual(inventory.inputs, []);
  assert.ok(took < 3000, `took ${String(Math.round(took))} ms`);
});
