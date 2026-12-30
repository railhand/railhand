import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { runGit } from '@railhand/core-testkit';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, fakeReader, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

test('TC-401 a profile without architecture gives Gate 4 NOT_VERIFIED with the reason', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const results = await runGates(await gateInput(t, repo, { gates: [4] }), gateDeps({ exec: exec.fn }));
  assert.equal(results.length, 1);
  assert.equal(at(results, 0).gate, 4);
  assert.equal(at(results, 0).status, 'NOT_VERIFIED');
  assert.match(at(results, 0).reason, /no command in profile/);
  assert.equal(exec.calls.length, 0);
});

test('TC-401 an empty command string counts as missing', async (t) => {
  const repo = await makeRepo(t);
  const results = await runGates(await gateInput(t, repo, { gates: [4], profile: { commands: { architecture: '   ' } } }), gateDeps());
  assert.equal(at(results, 0).status, 'NOT_VERIFIED');
});

test('TC-402 a tool that cannot start gives ERROR for Gate 2, and gitleaks exit 1 gives ERROR for Gate 5', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  const exec = new FakeExec((call) => {
    if (call.program === 'lint-tool') throw new OrchError('permanent', 'Cannot start lint-tool: not found on PATH');
    if (call.program === 'gitleaks') return { exitCode: 1, stderr: 'boom' };
    return undefined;
  });
  const input = await gateInput(t, repo, { gates: [2, 5], profile: { commands: { lint: 'lint-tool --all' } } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  assert.deepEqual(
    results.map((result) => [result.gate, result.status, result.errorKind]),
    [
      [2, 'ERROR', 'transient'],
      [5, 'ERROR', 'transient'],
    ],
  );
  assert.match(at(results, 0).reason, /cannot start lint-tool/);
  assert.match(at(results, 1).reason, /exit code 1/);
});

test('TC-402 a timeout and a stop by a signal give ERROR', async (t) => {
  const repo = await makeRepo(t);
  const timeout = new FakeExec(() => ({ exitCode: -1, timedOut: true }));
  const first = await runGates(await gateInput(t, repo, { gates: [4], profile: { commands: { architecture: 'arch' }, timeouts: { architecture: 2 } } }), gateDeps({ exec: timeout.fn }));
  assert.equal(at(first, 0).status, 'ERROR');
  assert.match(at(first, 0).reason, /timed out after 2 minutes/);
  assert.equal(timeout.calls[0]?.options.timeoutMs, 120_000);
  const signal = new FakeExec(() => ({ exitCode: -1 }));
  const second = await runGates(await gateInput(t, repo, { gates: [4], profile: { commands: { architecture: 'arch' } } }), gateDeps({ exec: signal.fn }));
  assert.equal(at(second, 0).status, 'ERROR');
  assert.match(at(second, 0).reason, /signal/);
  assert.equal(signal.calls[0]?.options.timeoutMs, 30 * 60_000);
});

test('TC-408 format changes 2 files and lint exits 0, Gate 2 passes with the 2 files in the commit list', async (t) => {
  const repo = await makeRepo(t, { 'src/A.kt': 'class A\n', 'src/C.kt': 'class C\n' });
  await writeFiles(repo, { 'src/Pre.kt': 'class Pre\n' });
  const exec = new FakeExec(async (call) => {
    if (call.program === 'fmt') {
      await writeFile(join(repo, 'src/A.kt'), 'class A {}\n');
      await writeFile(join(repo, 'src/New.kt'), 'class New\n');
    }
    return undefined;
  });
  const profile = { commands: { format: 'fmt --check', lint: 'lint-tool' } };
  const results = await runGates(await gateInput(t, repo, { gates: [2], profile }), gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 0).status, 'PASSED', at(results, 0).reason);
  assert.deepEqual(at(results, 0).changedFiles, ['src/A.kt', 'src/New.kt']);
  assert.deepEqual(exec.lines(), ['fmt --check', 'lint-tool']);
  assert.equal(exec.calls[0]?.options.cwd, repo);
});

test('TC-408 a non-zero lint exit code is FAILED with the log excerpt and the command', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec((call) => (call.program === 'lint-tool' ? { exitCode: 2, stdout: 'ok line\nERROR in src/A.kt\n' } : undefined));
  const profile = { commands: { format: 'fmt', lint: 'lint-tool' } };
  const results = await runGates(await gateInput(t, repo, { gates: [2], profile }), gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 0).status, 'FAILED');
  assert.equal(at(results, 0).exitCode, 2);
  assert.match(at(results, 0).excerpt, /ERROR in src\/A\.kt/);
  assert.equal(at(results, 0).command, 'fmt, lint-tool');
  assert.equal(at(results, 0).errorKind, undefined);
});

test('TC-416 an architecture command that exits 1 gives Gate 4 FAILED', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec(() => ({ exitCode: 1, stderr: 'rule broken' }));
  const results = await runGates(await gateInput(t, repo, { gates: [4], profile: { commands: { architecture: 'arch --strict' } } }), gateDeps({ exec: exec.fn }));
  assert.equal(at(results, 0).status, 'FAILED');
  assert.match(at(results, 0).excerpt, /rule broken/);
});

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else out.push(full.slice(base.length));
  }
  return out.sort();
}

test('TC-428 the exec call is exactly the profile command and the runner writes no file in the checkout', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/New.kt': 'class New\n' });
  const before = await listFiles(repo);
  const exec = new FakeExec();
  const profile = { commands: { fullCheck: 'mvn clean verify', architecture: './gradlew check' }, coverageReport: 'target/jacoco.xml', coverageFormat: 'jacoco' };
  const results = await runGates(await gateInput(t, repo, { gates: [3, 4, 5], testMode: 'pre-pr', profile }), gateDeps({ exec: exec.fn, coverage: [fakeReader('jacoco', { files: [] })] }));
  assert.equal(exec.calls[0]?.line, 'mvn clean verify');
  assert.deepEqual(at(exec.calls, 0).args, ['clean', 'verify']);
  assert.equal(exec.calls[1]?.program, join(repo, 'gradlew'));
  assert.ok(results.length === 3);
  assert.deepEqual(await listFiles(repo), before);
  assert.equal((await runGit(['status', '--porcelain'], { cwd: repo })).trim(), '?? src/New.kt');
});

test('commands have no shell and the env is the given env only', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [4], env: { PATH: '/bin', TOKEN: 'x' }, profile: { commands: { architecture: 'arch "two words" plain' } } });
  await runGates(input, gateDeps({ exec: exec.fn }));
  assert.deepEqual(exec.calls[0]?.args, ['two words', 'plain']);
  assert.deepEqual(at(exec.calls, 0).options.env, { PATH: '/bin', TOKEN: 'x' });
  assert.ok((await stat(repo)).isDirectory());
});

test('a relative program path of a command is a file of the checkout, a plain name and an absolute path stay', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const commands = { format: 'scripts/format.sh --check', lint: 'vendor/bin/phpunit', architecture: `"${process.execPath}" -v` };
  await runGates(await gateInput(t, repo, { gates: [2, 4], profile: { commands } }), gateDeps({ exec: exec.fn }));
  assert.deepEqual(exec.calls.map((call) => call.program), [join(repo, 'scripts', 'format.sh'), join(repo, 'vendor', 'bin', 'phpunit'), process.execPath]);
});
