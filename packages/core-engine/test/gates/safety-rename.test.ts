import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGit } from '@railhand/core-testkit';
import { collectDiff } from '../../src/gates/diff.ts';
import { loadPatterns } from '../../src/gates/patterns.ts';
import { checkSafety } from '../../src/gates/safety.ts';
import type { SafetyOptions } from '../../src/gates/safety.ts';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeReviewer, gateDeps, gateInput, makeRepo, textDiff, writeFiles } from './helpers.ts';

async function options(patch: Partial<SafetyOptions> = {}): Promise<SafetyOptions> {
  return { maxDiffLines: 1000, patterns: await loadPatterns(), overridePaths: [], formatChanged: [], hasLicensesCommand: false, ...patch };
}

const BASE = { 'src/main/FooTest.kt': '@Test\nfun a() {}\n@Test\nfun b() {}\n', 'src/main/Bar.kt': 'class Bar\nline2\nline3\nline4\n' };

test('renaming a test file to a name outside the test patterns fails (real git mv)', async (t) => {
  const repo = await makeRepo(t, BASE);
  await runGit(['checkout', '-b', 'feature'], { cwd: repo });
  await runGit(['mv', 'src/main/FooTest.kt', 'src/main/Foo.kt.bak'], { cwd: repo });
  const diff = await collectDiff(repo, 'main');
  const file = at(diff.files, 0);
  assert.equal(file.status, 'renamed');
  const plan = { part: 1, touches: ['src/main/'], task: 't' };
  const result = checkSafety(diff.files, { commands: {} }, plan, [], await options());
  assert.equal(result.status, 'FAILED');
  assert.match(result.reason, /FooTest\.kt/);
});

test('renaming a test file to another test file name passes', async (t) => {
  const repo = await makeRepo(t, BASE);
  await runGit(['checkout', '-b', 'feature'], { cwd: repo });
  await runGit(['mv', 'src/main/FooTest.kt', 'src/main/FooBarTest.kt'], { cwd: repo });
  const diff = await collectDiff(repo, 'main');
  const plan = { part: 1, touches: ['src/main/'], task: 't' };
  const result = checkSafety(diff.files, { commands: {} }, plan, [], await options());
  assert.equal(result.status, 'PASSED', result.reason);
});

test('the old path of a rename must be in touches', async (t) => {
  const repo = await makeRepo(t, BASE);
  await runGit(['checkout', '-b', 'feature'], { cwd: repo });
  await runGit(['mv', 'src/main/Bar.kt', 'src/other/Bar.kt'], { cwd: repo }).catch(async () => {
    await writeFiles(repo, { 'src/other/.keep': '' });
    await runGit(['mv', 'src/main/Bar.kt', 'src/other/Bar.kt'], { cwd: repo });
  });
  const diff = await collectDiff(repo, 'main');
  assert.equal(at(diff.files, 0).oldPath, 'src/main/Bar.kt');
  const onlyNew = { part: 1, touches: ['src/other/'], task: 't' };
  const failed = checkSafety(diff.files, { commands: {} }, onlyNew, [], await options());
  assert.equal(failed.status, 'FAILED');
  assert.match(failed.reason, /src\/main\/Bar\.kt/);
  const both = { part: 1, touches: ['src/other/', 'src/main/Bar.kt'], task: 't' };
  assert.equal(checkSafety(diff.files, { commands: {} }, both, [], await options()).status, 'PASSED');
});

test('Gate 6 plans a review prompt once when two plugin checks name the same prompt', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const check = { id: 'kt-one', description: 'd', prompt: 'review-kotlin', role: 'quality-engineer', appliesTo: ['**/*.kt'] };
  const reviewer = new FakeReviewer();
  const input = await gateInput(t, repo, { gates: [6], reviewChecks: [check, { ...check, id: 'kt-two' }, { ...check, id: 'dup-core', prompt: 'review-code-spec' }] });
  await runGates(input, gateDeps({ agents: reviewer }));
  assert.deepEqual(reviewer.inputs.map((unit) => unit.promptId), ['review-code-spec', 'review-code-standards', 'review-kotlin']);
});

const DEPENDENCY_LINES: [string, string[]][] = [
  ['pom.xml', ['<dependency><groupId>x</groupId><artifactId>y</artifactId></dependency>']],
  ['pyproject.toml', ['  "requests>=2.31",']],
  ['pyproject.toml', ['requests = "^2.31"']],
  ['uv.lock', ['name = "requests"']],
  ['composer.json', ['    "monolog/monolog": "^3.0",']],
  ['composer.lock', ['            "name": "monolog/monolog",']],
  ['gradle/libs.versions.toml', ['guava = "33.0.0-jre"']],
];

test('dependency patterns: one line dependencies, pyproject.toml, uv.lock, composer and version catalogs add a dependency', async () => {
  for (const [path, lines] of DEPENDENCY_LINES) {
    const result = checkSafety([textDiff(path, lines)], { commands: {} }, { part: 1, touches: [path], task: 't' }, [], await options());
    assert.equal(result.addsDependency, true, `${path}: ${lines.join('')}`);
  }
  const plain = checkSafety([textDiff('pyproject.toml', ['name = "demo"', 'version = "1.0"'])], { commands: {} }, { part: 1, touches: ['pyproject.toml'], task: 't' }, [], await options());
  assert.equal(plain.addsDependency, false);
});
