import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../../src/gates/runner.ts';
import { exec as realExec } from '../../src/platform/exec.ts';
import { at, FakeExec, fakeGitleaks, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const SECRET = 'AKIAABCDEFGHIJKLMNOP';

const LEAK_SCRIPT = [
  'report=""',
  'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then report="$2"; fi; shift; done',
  'cat > /dev/null',
  `printf '[{"RuleID":"aws-access-token","File":"","StartLine":6,"Secret":"${SECRET}","Match":"key = ${SECRET}"}]' > "$report"`,
  'exit 3',
].join('\n');

test('TC-419 gitleaks exit 3 with one leak gives FAILED with file and line, and the secret is not in the result', async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'class A\n' });
  await writeFiles(repo, { 'src/Config.kt': `package x\nclass Config {\n  val a = 1\n  val b = 2\n  val c = 3\n  val key = "${SECRET}"\n}\n` });
  const path = await fakeGitleaks(t, LEAK_SCRIPT);
  const input = await gateInput(t, repo, { gates: [5], env: { PATH: path } });
  const results = await runGates(input, gateDeps({ exec: realExec }));
  const gate = at(results, 0);
  assert.equal(gate.status, 'FAILED', gate.reason);
  assert.match(gate.reason, /src\/Config\.kt:\d+/);
  assert.deepEqual(gate.violations?.map((entry) => [entry.rule, entry.path]), [['secret', 'src/Config.kt']]);
  assert.ok(!JSON.stringify(gate).includes(SECRET));
});

test('TC-419 a report with a file name and line is used as it is', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const script = [
    'report=""',
    'while [ $# -gt 0 ]; do if [ "$1" = "--report-path" ]; then report="$2"; fi; shift; done',
    'cat > /dev/null',
    'printf \'[{"RuleID":"generic-api-key","File":"src/B.kt","StartLine":7}]\' > "$report"',
    'exit 3',
  ].join('\n');
  const path = await fakeGitleaks(t, script);
  const results = await runGates(await gateInput(t, repo, { gates: [5], env: { PATH: path } }), gateDeps({ exec: realExec }));
  assert.match(at(results, 0).reason, /src\/B\.kt:7/);
});

test('gitleaks exit 0 is clean, and the call has stdin, the exit code 3 and the report path outside the checkout', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const exec = new FakeExec();
  const results = await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 0).status, 'PASSED', at(results, 0).reason);
  const call = at(exec.calls, 0);
  assert.equal(call.program, 'gitleaks');
  assert.deepEqual(call.args.slice(0, 5), ['stdin', '--exit-code', '3', '--report-format', 'json']);
  assert.match(call.options.input ?? '', /\+class B/);
  const reportPath = call.args[call.args.indexOf('--report-path') + 1] ?? '';
  assert.ok(!reportPath.startsWith(repo));
});

test('gitleaks that is not installed gives ERROR', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const input = await gateInput(t, repo, { gates: [5], env: { PATH: '/nonexistent-folder' }, gitleaks: 'gitleaks-not-here' });
  const results = await runGates(input, gateDeps({ exec: realExec }));
  assert.equal(at(results, 0).status, 'ERROR');
  assert.equal(at(results, 0).errorKind, 'transient');
  assert.match(at(results, 0).reason, /cannot start gitleaks-not-here/);
});

test('an empty diff is not scanned', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const results = await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 0).status, 'PASSED');
  assert.equal(exec.calls.length, 0);
});

test('TC-417 a diff of 1001 lines and a change under .github/ fail Gate 5 in a real checkout', async (t) => {
  const repo = await makeRepo(t);
  const lines = Array.from({ length: 1001 }, (_, index) => `line ${String(index)}`).join('\n');
  await writeFiles(repo, { 'src/Big.kt': `${lines}\n` });
  const big = await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps());
  assert.equal(at(big, 0).status, 'FAILED');
  assert.match(at(big, 0).reason, /1001/);
  const other = await makeRepo(t);
  await writeFiles(other, { '.github/workflows/ci.yml': 'name: ci\n' });
  const flow = await runGates(await gateInput(t, other, { gates: [5], plan: { part: 1, touches: ['.github/'], task: 't' } }), gateDeps());
  assert.equal(at(flow, 0).status, 'FAILED');
  assert.match(at(flow, 0).reason, /\.github\/workflows\/ci\.yml/);
});

test('TC-418 a test file that gets @Disabled fails Gate 5 and names the file', async (t) => {
  const repo = await makeRepo(t, { 'src/test/FooTest.kt': '@Test\nfun a() {}\n' });
  await writeFiles(repo, { 'src/test/FooTest.kt': '@Disabled\n@Test\nfun a() {}\n' });
  const results = await runGates(await gateInput(t, repo, { gates: [5] }), gateDeps());
  assert.equal(at(results, 0).status, 'FAILED');
  assert.match(at(results, 0).reason, /src\/test\/FooTest\.kt/);
});

test('TC-420 a new dependency runs commands.licenses, and a failing license command fails the gate', async (t) => {
  const repo = await makeRepo(t, { 'pom.xml': '<project>\n</project>\n' });
  await writeFiles(repo, { 'pom.xml': '<project>\n<dependency>\n</dependency>\n</project>\n' });
  const exec = new FakeExec((call) => (call.program === 'license-tool' ? { exitCode: 1, stdout: 'GPL found' } : undefined));
  const profile = { commands: { licenses: 'license-tool --check' } };
  const results = await runGates(await gateInput(t, repo, { gates: [5], profile }), gateDeps({ exec: exec.fn }));
  assert.ok(exec.lines().includes('license-tool --check'));
  assert.equal(at(results, 0).status, 'FAILED');
  assert.match(at(results, 0).excerpt, /GPL found/);
});

test('TC-421 a changed file that is not in touches and is in the plan of running part 3 gives a conflict', async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'a\n', 'src/B.kt': 'b\n' });
  await writeFiles(repo, { 'src/B.kt': 'b2\n' });
  const input = await gateInput(t, repo, { gates: [5], plan: { part: 1, touches: ['src/A.kt'], task: 't' }, others: [{ part: 3, touches: ['src/B.kt'] }] });
  const results = await runGates(input, gateDeps());
  assert.equal(at(results, 0).status, 'FAILED');
  assert.deepEqual(at(results, 0).conflicts, [{ path: 'src/B.kt', part: 3 }]);
});

test('Gate 5 gives ERROR when the diff cannot be read', async (t) => {
  const repo = await makeRepo(t);
  const results = await runGates(await gateInput(t, repo, { gates: [5], baseRef: 'no-such-ref' }), gateDeps());
  assert.equal(at(results, 0).status, 'ERROR');
  assert.match(at(results, 0).reason, /cannot read the diff/);
});

test('files changed by the format command of Gate 2 do not need to be in touches', async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'a\n', 'docs/f.md': 'f\n' });
  const exec = new FakeExec(async (call) => {
    if (call.program === 'fmt') await writeFiles(repo, { 'docs/f.md': 'formatted\n' });
    return undefined;
  });
  const profile = { commands: { format: 'fmt' } };
  const results = await runGates(await gateInput(t, repo, { gates: [2, 5], profile, plan: { part: 1, touches: ['src/A.kt'], task: 't' } }), gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 1).status, 'PASSED', at(results, 1).reason);
});
