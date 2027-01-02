import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo } from './helpers.ts';

test('TC-409 the diff of Gate 3 is read before the tests run, and Gate 5 reads its own, so it sees the build output that git does not ignore', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec(async (call) => {
    if (call.line !== 'npm test') return undefined;
    await mkdir(join(repo, 'build'), { recursive: true });
    await writeFile(join(repo, 'build', 'out.txt'), 'output of the test run');
    return undefined;
  });
  const input = await gateInput(t, repo, { gates: [3, 5], profile: { commands: { fastTest: 'npm test' } } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  assert.equal(exec.lines().includes('npm test'), true);
  const gate5 = results.find((result) => result.gate === 5);
  assert.ok(gate5);
  const touches = gate5.checks.find((check) => check.id === 'touches');
  assert.equal(touches?.status, 'FAILED');
  assert.equal(touches.reason, 'build/out.txt is not in the touches of part 1');
  assert.equal(at(results, 0).gate, 3);
});
