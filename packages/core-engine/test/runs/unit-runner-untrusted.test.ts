import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
import { makeRunner, VALID_AGENT_RESULT, writes } from './helpers.ts';

async function makeCheckout(t: Parameters<typeof tempDir>[0]): Promise<string> {
  const checkout = await tempDir(t);
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'a.txt'), 'a');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  return checkout;
}

test('a unit with untrustedCheckout gives the agent module untrustedCheckout true, also in the repair run', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"summary":1}'), writes(VALID_AGENT_RESULT)] });
  const checkout = await makeCheckout(t);
  const result = await kit.runner.run(kit.input({ checkout, untrustedCheckout: true }));
  assert.ok(result.ok);
  assert.equal(result.repaired, true);
  assert.equal(kit.agent.inputs.length, 2);
  for (const input of kit.agent.inputs) {
    assert.equal(input.cwd, checkout);
    assert.equal(input.untrustedCheckout, true);
  }
});

test('a unit without untrustedCheckout has no such key in the input of the agent module', async (t) => {
  const kit = await makeRunner(t);
  const checkout = await makeCheckout(t);
  const result = await kit.runner.run(kit.input({ checkout }));
  assert.ok(result.ok);
  assert.equal(kit.agent.inputs.length, 1);
  assert.ok(!Object.hasOwn(kit.agent.inputs[0] ?? {}, 'untrustedCheckout'));
});

test('TC-645 prompt.md of a run in an untrusted checkout names the checkout, also in the repair run', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"summary":1}'), writes(VALID_AGENT_RESULT)] });
  const checkout = await makeCheckout(t);
  await kit.runner.run(kit.input({ checkout, untrustedCheckout: true }));
  assert.equal(kit.agent.inputs.length, 2);
  for (const input of kit.agent.inputs) {
    // The agent module does not add this folder to the agent, so `prompt.md` is the only place that tells the path.
    assert.ok((await readFile(input.promptFile, 'utf8')).includes(`\nCheckout: ${checkout}\n`));
  }
});

test('TC-645 prompt.md of a run that works in the checkout has no Checkout line', async (t) => {
  const kit = await makeRunner(t);
  const checkout = await makeCheckout(t);
  await kit.runner.run(kit.input({ checkout }));
  assert.doesNotMatch(await readFile(kit.agent.inputs[0]?.promptFile ?? '', 'utf8'), /^Checkout:/m);
});

test('TC-676 with agent.loadUserSettings each run of a unit asks the agent module for the settings of the user', async (t) => {
  const kit = await makeRunner(t, { config: { agent: { loadUserSettings: true } }, behaviors: [writes('{"summary":1}'), writes(VALID_AGENT_RESULT)] });
  const checkout = await makeCheckout(t);
  await kit.runner.run(kit.input({ checkout }));
  assert.deepEqual(kit.agent.inputs.map((input) => input.loadUserSettings), [true, true]);
});

test('TC-676 without agent.loadUserSettings the input of the agent module has no such key', async (t) => {
  const kit = await makeRunner(t);
  const checkout = await makeCheckout(t);
  await kit.runner.run(kit.input({ checkout }));
  assert.equal(kit.agent.inputs.length, 1);
  assert.ok(!Object.hasOwn(kit.agent.inputs[0] ?? {}, 'loadUserSettings'));
});

test('TC-677 a run in an untrusted checkout never asks for the settings of the user, also with agent.loadUserSettings', async (t) => {
  const kit = await makeRunner(t, { config: { agent: { loadUserSettings: true } }, behaviors: [writes('{"summary":1}'), writes(VALID_AGENT_RESULT)] });
  const checkout = await makeCheckout(t);
  await kit.runner.run(kit.input({ checkout, untrustedCheckout: true }));
  assert.equal(kit.agent.inputs.length, 2);
  for (const input of kit.agent.inputs) {
    assert.equal(input.untrustedCheckout, true);
    assert.ok(!Object.hasOwn(input, 'loadUserSettings'));
  }
});
