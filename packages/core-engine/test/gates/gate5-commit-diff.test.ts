import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

test('TC-450 Gate 5 checks the files that the full check and the architecture command write, before they are committed (AC-408.9)', async (t) => {
  const repo = await makeRepo(t);
  let scanned = '';
  const exec = new FakeExec(async (call) => {
    if (call.line === 'npm test') await writeFiles(repo, { '.github/workflows/x.yml': 'on: push\n' });
    if (call.line === 'npm run arch') await writeFiles(repo, { 'src/leak.txt': 'made-up-token-of-the-test\n' });
    if (call.program === 'gitleaks') scanned += call.options.input ?? '';
    return undefined;
  });
  const input = await gateInput(t, repo, { testMode: 'pre-pr', gates: [2, 3, 4, 5], profile: { commands: { fullCheck: 'npm test', architecture: 'npm run arch' } } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  const gate5 = at(results, 3);
  assert.equal(gate5.status, 'FAILED');
  assert.deepEqual(
    gate5.violations?.map((violation) => [violation.rule, violation.path]),
    [['protected-path', '.github/workflows/x.yml'], ['touches', '.github/workflows/x.yml']],
  );
  assert.match(scanned, /made-up-token-of-the-test/, 'the secret scan reads the file that the architecture command wrote');
});

test('TC-451 the touches check names the files once, at most 20 of them and the number of the others (AC-408.10)', async (t) => {
  const repo = await makeRepo(t);
  const names = Array.from({ length: 23 }, (_, index) => `out/file-${String(index + 10)}.txt`);
  await writeFiles(repo, Object.fromEntries(names.map((name) => [name, 'x\n'])));
  const input = await gateInput(t, repo, { gates: [5] });
  const gate5 = at(await runGates(input, gateDeps()), 0);
  const touches = gate5.checks.find((check) => check.id === 'touches');
  assert.equal(touches?.reason, `${names.slice(0, 20).join(', ')} and 3 more are not in the touches of part 1`);
  assert.equal(gate5.violations?.length, 23, 'each file is still one violation');
});
