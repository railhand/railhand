import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeReviewer, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const CHECK = { id: 'kt-check', description: 'd', prompt: 'review-kotlin', role: 'quality-engineer', appliesTo: ['**/*.kt'] };

async function repoWithChange(t: Parameters<typeof makeRepo>[0]): Promise<string> {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'src/B.kt': 'class B\n' });
  return repo;
}

test('TC-620 a plugin review check that fails to run does not change Gate 6, it adds a finding', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer({ 'review-kotlin': undefined });
  const results = await runGates(await gateInput(t, repo, { gates: [6], reviewChecks: [CHECK] }), gateDeps({ agents: reviewer }));
  const gate = at(results, 0);
  assert.equal(gate.status, 'PASSED');
  assert.equal(gate.errorKind, undefined);
  const plugin = gate.reviews?.find((review) => review.origin === 'plugin');
  assert.equal(plugin?.id, 'kt-check');
  assert.equal(at(plugin.findings, 0).ruleId, 'REVIEW-CHECK-NOT-RUN');
  assert.equal(at(plugin.findings, 0).severity, 'MEDIUM');
});

test('a core review that fails to run is still an ERROR', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer({ 'review-code-standards': undefined });
  const gate = at(await runGates(await gateInput(t, repo, { gates: [6] }), gateDeps({ agents: reviewer })), 0);
  assert.equal(gate.status, 'ERROR');
});

test('Gate 6 alone gets the saved results of Gates 2 to 5 as variable and context file', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer();
  const saved = '# Gate results\n\n| 2 | Format | PASSED |\n| 3 | Tests | PASSED |\n';
  await runGates(await gateInput(t, repo, { gates: [6], gateResults: saved }), gateDeps({ agents: reviewer }));
  assert.ok(reviewer.inputs.length >= 2);
  for (const unit of reviewer.inputs) {
    assert.equal(unit.variables.gateResults, saved);
    assert.equal((unit.contextFiles ?? []).find((file) => file.name === 'gate-results.md')?.content, saved);
  }
});

test('the context files of the request reach each review, and review-code-spec gets no repoKnowledge variable', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer();
  const contextFiles = [{ name: 'knowledge/limitations.md', content: 'LIM-001' }, { name: 'plan.md', content: '# Plan' }];
  await runGates(await gateInput(t, repo, { gates: [6], contextFiles }), gateDeps({ agents: reviewer }));
  for (const unit of reviewer.inputs) {
    const names = (unit.contextFiles ?? []).map((file) => file.name);
    assert.ok(names.includes('knowledge/limitations.md') && names.includes('plan.md') && names.includes('gate-results.md'), names.join(','));
  }
  assert.equal('repoKnowledge' in at(reviewer.inputs, 0).variables, false);
  assert.equal(at(reviewer.inputs, 1).promptId, 'review-code-standards');
  assert.equal(at(reviewer.inputs, 1).variables.repoKnowledge, 'knowledge');
});

test('a stop during Gate 6 reaches the running review and starts no other review', async (t) => {
  const repo = await repoWithChange(t);
  const controller = new AbortController();
  const reviewer = new FakeReviewer();
  // The stop of the process, the kill switch or `cancel` comes while the first review runs.
  const agents = {
    run: (input: Parameters<FakeReviewer['run']>[0]) => {
      controller.abort();
      return reviewer.run(input);
    },
  };
  const gate = at(await runGates(await gateInput(t, repo, { gates: [6], signal: controller.signal }), gateDeps({ agents })), 0);
  assert.equal(reviewer.inputs.length, 1);
  assert.equal(at(reviewer.inputs, 0).signal, controller.signal);
  assert.equal(gate.status, 'ERROR', 'a gate without all its reviews never passes');
  assert.match(gate.reason, /the run was stopped/);
});
