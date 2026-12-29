import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo } from './helpers.ts';

const SECRET = 'tok-3f9a1c7e5b2d8a4f';
const mask = (text: string): string => text.replaceAll(SECRET, '***');
const failing = (): FakeExec => new FakeExec(() => ({ exitCode: 1, stderr: `error: request with ${SECRET} was refused\n` }));

test('TC-868 the log excerpt of a failed command of Gates 2 to 4 is masked before it goes on', async (t) => {
  const repo = await makeRepo(t);
  const profile = { commands: { lint: 'x', architecture: 'x', fullCheck: 'x' } };
  const results = await runGates(await gateInput(t, repo, { gates: [2, 3, 4], testMode: 'pre-pr', profile }), gateDeps({ exec: failing().fn, mask }));
  assert.equal(results.length, 3);
  for (const result of results) {
    assert.match(result.excerpt, /request with \*\*\* was refused/, `Gate ${String(result.gate)}`);
    assert.ok(!result.excerpt.includes(SECRET), `Gate ${String(result.gate)}`);
  }
});

test('TC-868 the log excerpt of a failed commands.install is masked', async (t) => {
  const repo = await makeRepo(t);
  const results = await runGates(await gateInput(t, repo, { gates: [2], profile: { commands: { install: 'x', lint: 'y' } } }), gateDeps({ exec: failing().fn, mask }));
  assert.match(at(results, 0).excerpt, /request with \*\*\* was refused/);
  assert.ok(!at(results, 0).excerpt.includes(SECRET));
});
