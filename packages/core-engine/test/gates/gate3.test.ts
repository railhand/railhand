import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CoverageModel } from '@railhand/core-api';
import { runGates } from '../../src/gates/runner.ts';
import { afterGates } from '../../src/gates/rounds.ts';
import { toReport } from '../../src/engine/gate-adapter.ts';
import { at, FakeExec, fakeReader, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

const EMPTY: CoverageModel = { files: [] };

test('TC-409 old reports are deleted before the run, fastTest gets the module, a failing fullCheck gives FIXING and round +1', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'target/site/jacoco/jacoco.xml': '<old/>', 'target/surefire-reports/a.xml': '<old/>' });
  const seen: boolean[] = [];
  const exec = new FakeExec(async (call) => {
    seen.push(await exists(join(repo, 'target/site/jacoco/jacoco.xml')), await exists(join(repo, 'target/surefire-reports')));
    return call.line.startsWith('mvn verify') ? { exitCode: 1, stdout: 'BUILD FAILURE\nERROR tests failed' } : undefined;
  });
  const profile = {
    commands: { fastTest: 'mvn -pl {module} -am test', fullCheck: 'mvn verify' },
    coverageReport: 'target/site/jacoco/jacoco.xml',
    coverageFormat: 'jacoco',
    testResults: ['target/surefire-reports'],
  };
  const reader = fakeReader('jacoco', EMPTY);
  const fix = await runGates(await gateInput(t, repo, { gates: [3], profile, changedModules: ['api'] }), gateDeps({ exec: exec.fn, coverage: [reader] }));
  assert.deepEqual(seen, [false, false]);
  assert.deepEqual(exec.lines(), ['mvn -pl api -am test']);
  assert.equal(at(fix, 0).checks[0]?.id, 'tests:api');
  assert.equal(at(fix, 0).checks.find((check) => check.id === 'coverage')?.status, 'NOT_VERIFIED');
  const full = await runGates(await gateInput(t, repo, { gates: [3], profile, testMode: 'pre-pr' }), gateDeps({ exec: exec.fn, coverage: [reader] }));
  assert.equal(exec.lines().at(-1), 'mvn verify');
  assert.equal(at(full, 0).status, 'FAILED');
  assert.equal(at(full, 0).checks.length, 1);
  assert.match(at(full, 0).excerpt, /ERROR tests failed/);
  const verdict = afterGates(full, 1, 3);
  assert.deepEqual([verdict.next, verdict.gateRounds, verdict.failed], ['FIXING', 2, [3]]);
});

test('TC-409 one fastTest run per changed module, and a command without {module} runs once', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [3], changedModules: ['api', 'core'], profile: { commands: { fastTest: 'mvn -pl {module} test' } } });
  await runGates(input, gateDeps({ exec: exec.fn }));
  assert.deepEqual(exec.lines(), ['mvn -pl api test', 'mvn -pl core test']);
  const once = new FakeExec();
  const plain = await gateInput(t, repo, { gates: [3], changedModules: ['api', 'core'], profile: { commands: { fastTest: 'npm test' } } });
  await runGates(plain, gateDeps({ exec: once.fn }));
  assert.deepEqual(once.lines(), ['npm test']);
});

test('TC-409 a failing test command stops at the first module and skips coverage', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec(() => ({ exitCode: 1 }));
  const input = await gateInput(t, repo, { gates: [3], changedModules: ['api', 'core'], profile: { commands: { fastTest: 'mvn -pl {module} test' } } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  assert.equal(exec.calls.length, 1);
  assert.equal(at(results, 0).status, 'FAILED');
});

test('TC-409 a profile path outside the checkout is an error and nothing is deleted', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'x' }, testResults: ['../outside'] } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 0).status, 'ERROR');
  assert.equal(exec.calls.length, 0);
});

test('TC-410 the test groups of skipTests are in the gate result as not run', async (t) => {
  const repo = await makeRepo(t);
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'npm test' }, skipTests: ['smoke'] } });
  const results = await runGates(input, gateDeps());
  assert.deepEqual(at(results, 0).notRun, ['smoke']);
});

test('TC-412 coverageFormat lcov without a reader gives coverage NOT_VERIFIED that names the reader', async (t) => {
  const repo = await makeRepo(t);
  const profile = { commands: { fullCheck: 'npm run check' }, coverageFormat: 'lcov', coverageReport: 'coverage/lcov.info' };
  const results = await runGates(await gateInput(t, repo, { gates: [3], testMode: 'pre-pr', profile }), gateDeps({ coverage: [fakeReader('jacoco', EMPTY)] }));
  const coverage = at(results, 0).checks.find((check) => check.id === 'coverage');
  assert.equal(coverage?.status, 'NOT_VERIFIED');
  assert.ok(coverage);
  assert.match(coverage.reason, /no CoverageReader for lcov/);
  assert.equal(at(results, 0).status, 'NOT_VERIFIED');
});

test('TC-412 a missing report file after the build gives NOT_VERIFIED that names the file', async (t) => {
  const repo = await makeRepo(t);
  const profile = { commands: { fullCheck: 'mvn verify' }, coverageFormat: 'jacoco', coverageReport: 'target/jacoco.xml' };
  const results = await runGates(await gateInput(t, repo, { gates: [3], testMode: 'pre-pr', profile }), gateDeps({ coverage: [fakeReader('jacoco', EMPTY)] }));
  const coverage = at(results, 0).checks.find((check) => check.id === 'coverage');
  assert.equal(coverage?.status, 'NOT_VERIFIED');
  assert.ok(coverage);
  assert.match(coverage.reason, /target\/jacoco\.xml/);
});

test('TC-411 new code coverage under the threshold gives FAILED with the percent', async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'a\n' });
  const lines = Array.from({ length: 10 }, (_, index) => `val v${String(index)} = ${String(index)}`).join('\n');
  await writeFiles(repo, { 'src/A.kt': `a\n${lines}\n`, 'target/jacoco.xml': '<report/>' });
  const model: CoverageModel = { files: [{ path: 'A.kt', coveredLines: [2, 3, 4, 5, 6, 7, 8, 9], missedLines: [10, 11], methods: [] }] };
  const profile = { commands: { fullCheck: 'mvn verify' }, coverageFormat: 'jacoco', coverageReport: 'target/jacoco.xml' };
  const reader = fakeReader('jacoco', model);
  const input = await gateInput(t, repo, { gates: [3], testMode: 'pre-pr', profile });
  // The fake command writes the report again, as a real build would.
  const rebuilt = new FakeExec(async () => {
    await writeFiles(repo, { 'target/jacoco.xml': '<report/>' });
    return undefined;
  });
  const results = await runGates(input, gateDeps({ exec: rebuilt.fn, coverage: [reader] }));
  assert.equal(at(results, 0).coveragePercent, 80);
  assert.equal(at(results, 0).checks.find((check) => check.id === 'coverage')?.status, 'FAILED');
  assert.equal(at(results, 0).status, 'FAILED');
  assert.deepEqual(reader.paths, [join(repo, 'target/jacoco.xml')]);
});

async function crapRun(t: Parameters<typeof makeRepo>[0], model: CoverageModel, commands: Record<string, string> = {}, exec = new FakeExec()): ReturnType<typeof runGates> {
  const repo = await makeRepo(t, { 'src/A.kt': 'a\n' });
  const body = Array.from({ length: 9 }, (_, index) => `line ${String(index)}`).join('\n');
  await writeFiles(repo, { 'src/A.kt': `a\n${body}\n` });
  const profile = { commands: { fullCheck: 'build', ...commands }, coverageFormat: 'jacoco', coverageReport: 'report.xml' };
  const rebuilt = new FakeExec(async (call) => {
    await writeFiles(repo, { 'report.xml': '<r/>' });
    return exec.fn(call.program, call.args, call.options);
  });
  const input = await gateInput(t, repo, { gates: [3], testMode: 'pre-pr', profile });
  return runGates(input, gateDeps({ exec: rebuilt.fn, coverage: [fakeReader('jacoco', model)] }));
}

function methods(rows: [string, number, number][]): CoverageModel {
  return {
    files: [
      {
        path: 'A.kt',
        coveredLines: [2, 3, 4, 5, 6, 7, 8, 9, 10],
        missedLines: [],
        methods: rows.map(([name, complexity, line]) => ({ name, firstLine: line, lastLine: line, lineCoverage: 1, complexity })),
      },
    ],
  };
}

test('TC-414 methods with CRAP 30, 12 and 5 give FAILED and the gate report lists 30 then 12', async (t) => {
  const results = await crapRun(t, methods([['five', 5, 2], ['thirty', 30, 3], ['twelve', 12, 4]]));
  const gate = at(results, 0);
  assert.equal(gate.status, 'FAILED');
  assert.deepEqual(gate.crap?.map((entry) => entry.method), ['thirty', 'twelve']);
  const text = toReport(gate).excerpt;
  assert.ok(text.indexOf('thirty') < text.indexOf('twelve'));
  assert.ok(!text.includes('five'));
});

test('TC-415 a model without complexity and no complexity command gives CRAP NOT_VERIFIED', async (t) => {
  const model = methods([['m', 1, 2]]);
  const file = model.files[0];
  assert.ok(file);
  for (const method of file.methods) delete (method as { complexity?: number }).complexity;
  const results = await crapRun(t, model);
  assert.equal(at(results, 0).checks.find((check) => check.id === 'crap')?.status, 'NOT_VERIFIED');
  assert.equal(at(results, 0).status, 'NOT_VERIFIED');
});

test('TC-413 the complexity command output is used when the model has no complexity', async (t) => {
  const model = methods([['m', 1, 3]]);
  const file = model.files[0];
  assert.ok(file);
  for (const method of file.methods) delete (method as { complexity?: number }).complexity;
  const lines = JSON.stringify({ path: 'src/A.kt', method: 'm', firstLine: 3, complexity: 9 });
  const exec = new FakeExec((call) => (call.program === 'cc-tool' ? { stdout: `noise\n${lines}\n` } : undefined));
  const results = await crapRun(t, model, { complexity: 'cc-tool' }, exec);
  const crap = at(results, 0).checks.find((check) => check.id === 'crap');
  assert.equal(crap?.status, 'FAILED');
  assert.equal(at(results, 0).crap?.[0]?.complexity, 9);
});
