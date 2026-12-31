import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { CoverageModel } from '@railhand/core-api';
import { runGates } from '../../src/gates/runner.ts';
import type { CheckResult, GateProfile } from '../../src/gates/types.ts';
import { at, FakeExec, fakeReader, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

/** A report that has one Kotlin file and one Java file, both fully covered and simple. */
const MODEL: CoverageModel = {
  files: ['com/example/Known.kt', 'com/example/Known.java'].map((path) => ({
    path,
    coveredLines: [1],
    missedLines: [],
    methods: [{ name: 'run', firstLine: 1, lastLine: 1, lineCoverage: 1, complexity: 1 }],
  })),
};

/** Runs Gate 3 on a repository with the given new files and gives the coverage check and the CRAP check. */
async function checks(t: TestContext, files: Record<string, string>, model = MODEL, patch: Partial<GateProfile> = {}): Promise<{ coverage: CheckResult; crap: CheckResult }> {
  const repo = await makeRepo(t);
  await writeFiles(repo, files);
  // The test command writes the report, because Gate 3 deletes an old report first.
  const exec = new FakeExec(async () => {
    await writeFiles(repo, { 'target/jacoco.xml': '<report/>' });
    return undefined;
  });
  const profile = { commands: { fullCheck: 'mvn verify' }, coverageFormat: 'jacoco', coverageReport: 'target/jacoco.xml', ...patch };
  const input = await gateInput(t, repo, { gates: [3], testMode: 'pre-pr', profile });
  const results = await runGates(input, gateDeps({ exec: exec.fn, coverage: [fakeReader('jacoco', model)] }));
  const byId = (id: string): CheckResult => {
    const found = at(results, 0).checks.find((check) => check.id === id);
    assert.ok(found);
    return found;
  };
  return { coverage: byId('coverage'), crap: byId('crap') };
}

test('TC-412 a changed file that is not in the report gives coverage and CRAP NOT_VERIFIED with its name', async (t) => {
  const result = await checks(t, { 'src/main/kotlin/Missing.kt': 'class Missing\n', 'src/main/kotlin/com/example/Known.kt': 'class Known\n' });
  for (const check of [result.coverage, result.crap]) {
    assert.equal(check.status, 'NOT_VERIFIED');
    assert.match(check.reason, /not in the coverage report: src\/main\/kotlin\/Missing\.kt/);
    assert.doesNotMatch(check.reason, /Known\.kt/);
  }
});

test('TC-412 files that can never be in the report keep the result PASSED', async (t) => {
  const files = {
    'README.md': 'text\n',
    'build.gradle.kts': 'plugins {}\n',
    'src/test/kotlin/KnownTest.kt': 'class KnownTest\n',
    'src/integrationTest/kotlin/Flow.kt': 'class Flow\n',
    'src/main/java/com/example/package-info.java': 'package com.example;\n',
    'src/main/java/module-info.java': 'module example {}\n',
    'generated/Client.java': 'class Client {}\n',
    'src/main/java/com/example/Known.java': 'class Known {}\n',
  };
  const result = await checks(t, files, MODEL, { generatedPaths: ['generated/'] });
  assert.equal(result.coverage.status, 'PASSED', result.coverage.reason);
  assert.equal(result.crap.status, 'PASSED', result.crap.reason);
});

test('TC-412 a failed result stays FAILED when a changed file is also not in the report', async (t) => {
  const model: CoverageModel = { files: [{ path: 'Known.kt', coveredLines: [], missedLines: [1], methods: [{ name: 'run', firstLine: 1, lastLine: 1, lineCoverage: 0, complexity: 5 }] }] };
  const result = await checks(t, { 'src/Known.kt': 'class Known\n', 'src/Missing.kt': 'class Missing\n' }, model);
  assert.equal(result.coverage.status, 'FAILED');
  assert.equal(result.crap.status, 'FAILED');
});

test('TC-444 a new source file that is not read gives coverage and CRAP NOT_VERIFIED, also when the report has it', async (t) => {
  // Over 1 MB and over 100,000 lines, so the lines are only counted.
  const large = '// x\n'.repeat(250_000);
  const result = await checks(t, { 'src/main/kotlin/com/example/Known.kt': large, 'src/main/kotlin/Other.kt': large, 'logs/data.csv': large });
  for (const check of [result.coverage, result.crap]) {
    assert.equal(check.status, 'NOT_VERIFIED', check.reason);
    assert.match(check.reason, /too large or not readable to measure: src\/main\/kotlin\/Other\.kt, src\/main\/kotlin\/com\/example\/Known\.kt/);
    assert.doesNotMatch(check.reason, /data\.csv/);
  }
});
