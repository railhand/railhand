import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectDiff } from '../../src/gates/diff.ts';
import { checkSafety } from '../../src/gates/safety.ts';
import type { SafetyOptions } from '../../src/gates/safety.ts';
import { loadPatterns } from '../../src/gates/patterns.ts';
import type { GateProfile, PartPlan } from '../../src/gates/types.ts';
import { filesNotInReport } from '../../src/gates/uncovered.ts';
import { makeRepo, textDiff, writeFiles } from './helpers.ts';

const PROFILE: GateProfile = { commands: {}, protectedPaths: ['infra/**'], generatedPaths: ['build/generated/'] };
const PLAN: PartPlan = { part: 2, touches: ['src/A.kt', 'src/main/', 'web/**/*.ts', 'package.json'], task: 'do it' };

async function options(patch: Partial<SafetyOptions> = {}): Promise<SafetyOptions> {
  return { maxDiffLines: 1000, patterns: await loadPatterns(), overridePaths: [], formatChanged: [], hasLicensesCommand: false, ...patch };
}

test('TC-417 a diff of 1001 lines fails, 1000 lines passes', async () => {
  const lines = (count: number): string[] => Array.from({ length: count }, (_, index) => `l${String(index)}`);
  const big = checkSafety([textDiff('src/A.kt', lines(600), lines(401))], PROFILE, PLAN, [], await options());
  assert.equal(big.status, 'FAILED');
  assert.match(big.reason, /1001/);
  const ok = checkSafety([textDiff('src/A.kt', lines(600), lines(400))], PROFILE, PLAN, [], await options());
  assert.equal(ok.status, 'PASSED', ok.reason);
});

test('TC-417 .github, protectedPaths, overrides and generated paths fail', async () => {
  const opts = await options({ overridePaths: ['docs/overrides.md'] });
  for (const path of ['.github/workflows/ci.yml', 'infra/main.tf', 'docs/overrides.md', 'build/generated/X.java']) {
    const result = checkSafety([textDiff(path, ['x'])], PROFILE, { ...PLAN, touches: [path] }, [], opts);
    assert.equal(result.status, 'FAILED', path);
    assert.match(result.reason, new RegExp(path.replaceAll('.', '\\.')));
  }
});

test('TC-418 a test diff that adds @Disabled fails and names the file', async () => {
  const diff = textDiff('src/test/kotlin/FooTest.kt', ['@Disabled', '@Test', 'fun a() {}'], []);
  const result = checkSafety([diff], PROFILE, { ...PLAN, touches: ['src/test/'] }, [], await options());
  assert.equal(result.status, 'FAILED');
  assert.match(result.reason, /src\/test\/kotlin\/FooTest\.kt/);
  assert.match(result.reason, /Disabled/);
});

test('TC-418 a deleted test file and fewer test cases fail, more test cases pass', async () => {
  const opts = await options();
  const plan = { ...PLAN, touches: ['src/test/', 'web/'] };
  const gone = checkSafety([textDiff('src/test/FooTest.kt', [], ['@Test'], 'deleted')], PROFILE, plan, [], opts);
  assert.equal(gone.status, 'FAILED');
  assert.match(gone.reason, /deletes the test file/);
  const fewer = checkSafety([textDiff('web/a.test.ts', ['x'], ["it('a', () => {})", "it('b', () => {})"])], PROFILE, plan, [], opts);
  assert.equal(fewer.status, 'FAILED');
  assert.match(fewer.reason, /fewer test cases/);
  const more = checkSafety([textDiff('web/a.test.ts', ["it('a', () => {})", "it('b', () => {})"], ["it('a', () => {})"])], PROFILE, plan, [], opts);
  assert.equal(more.status, 'PASSED', more.reason);
  const skipPy = checkSafety([textDiff('tests/test_a.py', ['@pytest.mark.skip'])], PROFILE, { ...PLAN, touches: ['tests/'] }, [], opts);
  assert.equal(skipPy.status, 'FAILED');
});

test('TC-420 a dependency in pom.xml without a licenses command is NOT_VERIFIED and does not fail the gate', async () => {
  const diff = textDiff('pom.xml', ['<dependency>', '<groupId>x</groupId>', '</dependency>']);
  const result = checkSafety([diff], PROFILE, { ...PLAN, touches: ['pom.xml'] }, [], await options());
  assert.equal(result.status, 'NOT_VERIFIED');
  assert.equal(result.addsDependency, true);
  const license = result.checks.find((check) => check.id === 'licenses');
  assert.equal(license?.status, 'NOT_VERIFIED');
  assert.equal(license.reason, 'no command in profile');
  const withCommand = checkSafety([diff], PROFILE, { ...PLAN, touches: ['pom.xml'] }, [], await options({ hasLicensesCommand: true }));
  assert.equal(withCommand.status, 'PASSED');
  assert.equal(withCommand.addsDependency, true);
});

test('TC-420 a change of package.json that is not a dependency adds none', async () => {
  const result = checkSafety([textDiff('package.json', ['  "version": "1.2.3",', '  "name": "x",'])], PROFILE, PLAN, [], await options());
  assert.equal(result.addsDependency, false);
  const dep = checkSafety([textDiff('package.json', ['    "left-pad": "^1.3.0",'])], PROFILE, PLAN, [], await options());
  assert.equal(dep.addsDependency, true);
});

test('TC-421 a file that is not in touches fails, and another running part gives a conflict', async () => {
  const result = checkSafety([textDiff('src/B.kt', ['x'])], PROFILE, PLAN, [{ part: 3, touches: ['src/B.kt'] }], await options());
  assert.equal(result.status, 'FAILED');
  assert.deepEqual(result.conflicts, [{ path: 'src/B.kt', part: 3 }]);
  const alone = checkSafety([textDiff('src/B.kt', ['x'])], PROFILE, PLAN, [], await options());
  assert.equal(alone.status, 'FAILED');
  assert.deepEqual(alone.conflicts, []);
});

test('TC-421 without the files of the plan the touches check is NOT_VERIFIED, and the other checks still fail', async () => {
  const noPlan: PartPlan = { part: 2, touches: [], task: '', noPlan: true };
  const result = checkSafety([textDiff('src/B.kt', ['x'])], PROFILE, noPlan, [{ part: 3, touches: ['src/B.kt'] }], await options());
  assert.equal(result.status, 'NOT_VERIFIED', result.reason);
  assert.match(result.reason, /touches: the plan of part 2 has no tasks/);
  assert.deepEqual(result.conflicts, []);
  const protectedPath = checkSafety([textDiff('infra/main.tf', ['x'])], PROFILE, noPlan, [], await options());
  assert.equal(protectedPath.status, 'FAILED');
  assert.match(protectedPath.reason, /infra\/main\.tf/);
});

test('TC-421 files in touches (path, folder, glob), format changes and lock files of a touched build file pass', async () => {
  const diffs = [
    textDiff('src/A.kt', ['x']),
    textDiff('src/main/deep/C.kt', ['x']),
    textDiff('web/ui/x.ts', ['x']),
    textDiff('docs/format.md', ['x']),
    textDiff('package-lock.json', ['"resolved": "u"']),
  ];
  const result = checkSafety(diffs, PROFILE, PLAN, [], await options({ formatChanged: ['docs/format.md'], hasLicensesCommand: true }));
  assert.equal(result.status, 'PASSED', result.reason);
  const orphan = checkSafety([textDiff('sub/package-lock.json', ['x'])], PROFILE, PLAN, [], await options());
  assert.equal(orphan.status, 'FAILED');
});

test('safety passes for an empty diff', async () => {
  const result = checkSafety([], PROFILE, PLAN, [], await options());
  assert.equal(result.status, 'PASSED');
  assert.equal(result.gate, 5);
});

const TEST_PLAN: PartPlan = { part: 1, touches: ['src/test/', 'web/', 'tests/'], task: 't' };

async function testsStatus(path: string, added: string[], removed: string[] = []): Promise<string | undefined> {
  return checkSafety([textDiff(path, added, removed)], PROFILE, TEST_PLAN, [], await options()).checks.find((entry) => entry.id === 'tests')?.status;
}

test('a test that is turned into a comment counts as removed', async () => {
  const js = ["test('a', () => {});", "it('b', () => {});"];
  for (const comment of [(line: string) => `// ${line}`, (line: string) => `/* ${line} */`, (line: string) => `   * ${line}`, (line: string) => `/* ${line}`]) {
    assert.equal(await testsStatus('web/a.test.ts', js.map(comment), js), 'FAILED', comment('x'));
  }
  assert.equal(await testsStatus('src/test/java/FooTest.java', ['// @Test'], ['@Test']), 'FAILED');
  assert.equal(await testsStatus('tests/test_a.py', ['# def test_a():'], ['def test_a():']), 'FAILED');
  assert.equal(await testsStatus('tests/a.rs', ['// #[test]'], ['#[test]']), 'FAILED');
  assert.equal(await testsStatus('tests/FooTests.cs', ['// [Fact]'], ['[Fact]']), 'FAILED');
  // A comment before a test on the same line does not hide the test, and a removed comment is not a removed test.
  assert.equal(await testsStatus('src/test/java/FooTest.java', ['/* slow */ @Test'], ['@Test']), 'PASSED');
  assert.equal(await testsStatus('web/a.test.ts', ['x'], ["// test('old', () => {});"]), 'PASSED');
});

test('the skip forms of node:test and vitest fail', async () => {
  for (const line of ["test('a', { skip: 'broken' }, () => {});", "test('a', { skip: `${reason}` }, () => {});", '  t.skip();', "  t.todo('later');", "test.skipIf(true)('a', () => {});"]) {
    assert.equal(await testsStatus('web/a.test.ts', [line]), 'FAILED', line);
  }
  assert.equal(await testsStatus('web/a.test.ts', ["test('a', { skip: process.platform === 'win32' }, () => {});"]), 'PASSED');
});

test('a call of a method with the name test is not a new test case, a subtest is one', async () => {
  const removed = ["test('a', () => {});"];
  assert.equal(await testsStatus('web/a.test.ts', ['if (/^a/.test(name)) return;'], removed), 'FAILED');
  assert.equal(await testsStatus('web/a.test.ts', ["await t.test('a', () => {});"], removed), 'PASSED');
  assert.equal(await testsStatus('web/a.test.ts', ['x'], ["  await t.test('sub', () => {});"]), 'FAILED');
});

test('a new text file over 1 MB counts its lines in the diff size, a binary file of that size does not', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, {
    'src/big.txt': `${'x'.repeat(99)}\n`.repeat(20_000),
    'src/no-end.txt': `first\n${'a'.repeat(1_100_000)}`,
    'src/big.bin': `\u0000${'y\n'.repeat(600_000)}`,
  });
  const diff = await collectDiff(repo, 'main');
  const counts = Object.fromEntries(diff.files.map((file) => [file.path, file.addedCount]));
  assert.deepEqual(counts, { 'src/big.bin': 0, 'src/big.txt': 20_000, 'src/no-end.txt': 2 });
  assert.doesNotMatch(diff.text, /xxxxxxxxxx/, 'the text of a large file stays out of the diff');
  const result = checkSafety(diff.files, PROFILE, TEST_PLAN, [], await options());
  assert.equal(result.checks.find((entry) => entry.id === 'diff-size')?.status, 'FAILED', result.reason);
});

test('TC-440 a pattern that is too complex allows nothing in touches and hides nothing from coverage, but still protects', async () => {
  // Seven brace groups give 128 options, more than the 64 of a real glob (D-49).
  const complex = `src/${'{a,b}'.repeat(7)}.kt`;
  const opts = await options();
  const touches = checkSafety([textDiff('infra2/deploy.sh', ['x'])], PROFILE, { ...PLAN, touches: [complex] }, [], opts);
  assert.equal(touches.checks.find((entry) => entry.id === 'touches')?.status, 'FAILED', touches.reason);
  const other = checkSafety([textDiff('infra2/deploy.sh', ['x'])], PROFILE, { ...PLAN, touches: [] }, [{ part: 3, touches: [complex] }], opts);
  assert.deepEqual(other.conflicts, [{ path: 'infra2/deploy.sh', part: 3 }], 'another part may change it, so the conflict is reported');
  const protect = checkSafety([textDiff('web/app.ts', ['x'])], { ...PROFILE, protectedPaths: [complex] }, PLAN, [], opts);
  assert.equal(protect.checks.find((entry) => entry.id === 'protected-paths')?.status, 'FAILED', protect.reason);
  const report = { files: [{ path: 'src/Known.kt', coveredLines: [1], missedLines: [], methods: [] }] };
  assert.deepEqual(filesNotInReport(report, [textDiff('src/New.kt', ['x'], [], 'added')], { patterns: await loadPatterns(), generatedPaths: [complex] }), ['src/New.kt']);
});
