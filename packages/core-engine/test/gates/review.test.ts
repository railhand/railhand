import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixedClock } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { runGates } from '../../src/gates/runner.ts';
import { runGate1 } from '../../src/gates/spec-gates.ts';
import { afterGates, loopDecision } from '../../src/gates/rounds.ts';
import { renderGateReport } from '../../src/gates/report.ts';
import { at, FakeExec, FakeReviewer, finding, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';
import type { GateResult } from '../../src/gates/types.ts';

const SETTINGS = CoreConfigSchema.parse({}).gates.spec;

const CLEAN_FEATURE = {
  index: '# Index\n',
  parts: [
    {
      number: 1,
      title: 'One',
      slug: 'one',
      content: ['API Endpoints', 'Data Models', 'Error Handling', 'Test Scenarios', 'Acceptance Criteria', 'Out of Scope'].map((name) => `## ${name}\n\nNot applicable: nothing for ${name}.\n`).join('\n'),
    },
  ],
};

function gate1Input(reviewer: FakeReviewer, files = CLEAN_FEATURE): Parameters<typeof runGate1>[0] {
  return { storyKey: 'AB-1', round: 1, baseDir: join(tmpdir(), 'x'), files, kind: 'feature', decisions: '', settings: SETTINGS, repoKnowledge: 'knowledge', knowledgeFiles: [{ name: 'knowledge/a.md', content: 'k' }] };
}

test('TC-407 the script passes and review-spec returns a HIGH finding, Gate 1 fails and the run has no issue comments', async () => {
  const reviewer = new FakeReviewer({ 'review-spec': [finding('HIGH')] });
  const clock = fixedClock('2026-01-01T00:00:00Z');
  const result = await runGate1(gate1Input(reviewer), reviewer, clock);
  assert.equal(result.gate, 1);
  assert.equal(result.status, 'FAILED');
  assert.equal(reviewer.inputs.length, 1);
  const input = at(reviewer.inputs, 0);
  assert.equal(input.promptId, 'review-spec');
  assert.deepEqual(Object.keys(input.variables).sort(), ['repoKnowledge', 'spec']);
  assert.ok(!(input.contextFiles ?? []).some((file) => /comment|issue/i.test(file.name)));
  assert.equal(input.checkout, undefined);
});

test('TC-407 no review runs when the script has findings, and MEDIUM findings do not fail', async () => {
  const reviewer = new FakeReviewer();
  const vague = { ...CLEAN_FEATURE, index: 'The API must be fast.\n' };
  const failed = await runGate1(gate1Input(reviewer, vague), reviewer, fixedClock('2026-01-01T00:00:00Z'));
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.scriptFindings?.length, 1);
  assert.equal(reviewer.inputs.length, 0);
  const medium = new FakeReviewer({ 'review-spec': [finding('MEDIUM')] });
  const passed = await runGate1(gate1Input(medium), medium, fixedClock('2026-01-01T00:00:00Z'));
  assert.equal(passed.status, 'PASSED');
  assert.equal(passed.reviews?.[0]?.findings.length, 1);
});

test('TC-407 a review that does not give a result is an ERROR for the agent', async () => {
  const reviewer = new FakeReviewer({ 'review-spec': undefined });
  const result = await runGate1(gate1Input(reviewer), reviewer, fixedClock('2026-01-01T00:00:00Z'));
  assert.equal(result.status, 'ERROR');
  assert.equal(result.errorKind, 'agent');
});

async function repoWithChange(t: Parameters<typeof makeRepo>[0], file = 'src/B.kt'): Promise<string> {
  const repo = await makeRepo(t);
  await writeFiles(repo, { [file]: 'class B\n' });
  return repo;
}

const CHECK = { id: 'kt-check', description: 'd', prompt: 'review-kotlin', role: 'quality-engineer', appliesTo: ['**/*.kt'] };

test('TC-422 a review check for kt files does not run on a diff of only md files', async (t) => {
  const repo = await repoWithChange(t, 'docs/readme.md');
  const reviewer = new FakeReviewer();
  const input = await gateInput(t, repo, { gates: [6], reviewChecks: [CHECK], plan: { part: 1, touches: ['docs/'], task: 't' } });
  const results = await runGates(input, gateDeps({ agents: reviewer }));
  assert.deepEqual(reviewer.inputs.map((unit) => unit.promptId), ['review-code-spec', 'review-code-standards']);
  assert.equal(at(results, 0).status, 'PASSED');
});

test('TC-422 the review check runs when a kt file changed, and its findings do not fail the gate', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer({ 'review-kotlin': [finding('HIGH', 'plugin-rule')] });
  const results = await runGates(await gateInput(t, repo, { gates: [6], reviewChecks: [CHECK] }), gateDeps({ agents: reviewer }));
  assert.deepEqual(reviewer.inputs.map((unit) => unit.promptId), ['review-code-spec', 'review-code-standards', 'review-kotlin']);
  assert.equal(at(results, 0).status, 'PASSED');
  assert.equal(at(results, 0).reviews?.[2]?.origin, 'plugin');
});

test('Gate 6 of a story reviews code of the orchestrator, so its units are not marked untrusted, also for a plugin check', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer();
  await runGates(await gateInput(t, repo, { gates: [6], reviewChecks: [CHECK] }), gateDeps({ agents: reviewer }));
  assert.deepEqual(reviewer.inputs.map((unit) => unit.promptId), ['review-code-spec', 'review-code-standards', 'review-kotlin']);
  for (const unit of reviewer.inputs) {
    assert.equal(unit.checkout, repo);
    assert.equal(unit.untrustedCheckout, undefined);
  }
});

test('TC-423 a finding without ruleId is dropped and logged, a MEDIUM finding passes and is in the report', async (t) => {
  const repo = await repoWithChange(t);
  const noRule = { id: 'F9', severity: 'HIGH', quote: 'q', text: 'no rule', fix: 'f' };
  const reviewer = new FakeReviewer({ 'review-code-spec': [noRule, finding('MEDIUM', 'rule-m', 'F2')] });
  const logged: string[] = [];
  const logger = { debug: () => undefined, info: () => undefined, error: () => undefined, warn: (message: string) => void logged.push(message) };
  const results = await runGates(await gateInput(t, repo, { gates: [6] }), gateDeps({ agents: reviewer, logger }));
  assert.equal(at(results, 0).status, 'PASSED');
  assert.equal(at(results, 0).reviews?.[0]?.dropped, 1);
  assert.deepEqual(at(results, 0).reviews?.[0]?.findings.map((entry) => entry.severity), ['MEDIUM']);
  assert.equal(logged.length, 1);
  assert.match(logged[0] ?? '', /without ruleId/);
  assert.match(renderGateReport(results), /\[MEDIUM\] rule-m/);
});

test('TC-423 a HIGH or CRITICAL finding fails Gate 6', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer({ 'review-code-standards': [finding('CRITICAL')] });
  const results = await runGates(await gateInput(t, repo, { gates: [6] }), gateDeps({ agents: reviewer }));
  assert.equal(at(results, 0).status, 'FAILED');
});

test('TC-424 the review gets the Gate 2 to 5 results as a context file, read-only in the checkout', async (t) => {
  const repo = await repoWithChange(t);
  const exec = new FakeExec();
  const profile = { commands: { lint: 'lint-tool', architecture: 'arch-tool' } };
  const reviewer = new FakeReviewer();
  const results = await runGates(await gateInput(t, repo, { profile }), gateDeps({ exec: exec.fn, agents: reviewer }));
  assert.deepEqual(results.map((result) => result.gate), [2, 3, 4, 5, 6]);
  for (const unit of reviewer.inputs) {
    const file = unit.contextFiles?.find((entry) => entry.name === 'gate-results.md');
    assert.ok(file?.content);
    for (const gate of [2, 3, 4, 5]) assert.match(file.content, new RegExp(`\\| ${String(gate)} `));
    assert.equal(unit.variables.gateResults, file.content);
    assert.equal(unit.variables.reviewTarget, 'part');
    assert.equal(unit.checkout, repo);
    assert.match(unit.variables.diff ?? '', /\+class B/);
  }
});

test('Gate 6 does not run when a gate before failed', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer();
  const exec = new FakeExec(() => ({ exitCode: 1 }));
  const profile = { commands: { architecture: 'arch-tool' } };
  const results = await runGates(await gateInput(t, repo, { profile }), gateDeps({ exec: exec.fn, agents: reviewer }));
  assert.ok(!results.some((result) => result.gate === 6));
  assert.equal(reviewer.inputs.length, 0);
});

test('Gate 6 is an ERROR when a review does not give a result', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer({ 'review-code-spec': undefined });
  const results = await runGates(await gateInput(t, repo, { gates: [6] }), gateDeps({ agents: reviewer }));
  assert.equal(at(results, 0).status, 'ERROR');
  assert.equal(at(results, 0).errorKind, 'agent');
});

test('TC-426 each loop at its limit: gates, ci and rebase give BLOCKED, the bot loop gives HUMAN_REVIEW', () => {
  assert.deepEqual(loopDecision('gates', 3, 3), { state: 'BLOCKED', rounds: 3 });
  assert.deepEqual(loopDecision('ci', 3, 3), { state: 'BLOCKED', rounds: 3 });
  assert.deepEqual(loopDecision('rebase', 3, 3), { state: 'BLOCKED', rounds: 3 });
  assert.deepEqual(loopDecision('bot', 3, 3), { state: 'HUMAN_REVIEW', rounds: 3 });
  assert.deepEqual(loopDecision('gates', 2, 3), { state: 'FIXING', rounds: 3 });
  assert.deepEqual(loopDecision('bot', 0, 3), { state: 'FIXING', rounds: 1 });
});

test('TC-426 afterGates blocks at the limit, sends an ERROR to the lead and lets NOT_VERIFIED pass', () => {
  const base = { name: 'n', command: '', durationMs: 0, excerpt: '', reason: 'r', checks: [] };
  const failed: GateResult = { ...base, gate: 2, status: 'FAILED' };
  const errored: GateResult = { ...base, gate: 4, status: 'ERROR', errorKind: 'transient' };
  const open: GateResult = { ...base, gate: 5, status: 'NOT_VERIFIED' };
  assert.deepEqual(afterGates([failed], 3, 3), { next: 'BLOCKED', gateRounds: 3, failed: [2] });
  assert.deepEqual(afterGates([failed, errored], 0, 3), { next: 'LEAD', gateRounds: 0, failed: [], errorKind: 'transient' });
  assert.equal(afterGates([open], 0, 3).next, 'CONTINUE');
  assert.equal(afterGates([], 1, 3).gateRounds, 1);
});

test('TC-427 the report has one row per gate and separate lists for spec and standards findings', async (t) => {
  const repo = await repoWithChange(t);
  const reviewer = new FakeReviewer({
    'review-code-spec': [finding('MEDIUM', 'spec-rule', 'S1')],
    'review-code-standards': [finding('LOW', 'std-rule', 'T1')],
  });
  const profile = { commands: { lint: 'lint-tool' }, skipTests: ['smoke'] };
  const results = await runGates(await gateInput(t, repo, { profile }), gateDeps({ agents: reviewer }));
  const report = renderGateReport(results, { skipTests: ['smoke'], warnings: ['best-practices for java is old'] });
  const rows = report.split('\n').filter((line) => /^\| \d /.test(line));
  assert.equal(rows.length, results.length);
  const specAt = report.indexOf('## Spec findings');
  const standardsAt = report.indexOf('## Standards findings');
  assert.ok(specAt > 0 && standardsAt > specAt);
  assert.ok(report.indexOf('spec-rule') > specAt && report.indexOf('spec-rule') < standardsAt);
  assert.ok(report.indexOf('std-rule') > standardsAt);
  assert.match(report, /- smoke: not run/);
  assert.match(report, /best-practices for java is old/);
  assert.match(report, /NOT_VERIFIED/);
});

test('TC-410 the report lists a skipped test group as not run', () => {
  const report = renderGateReport([], { skipTests: ['smoke'] });
  assert.match(report, /smoke: not run/);
  assert.match(report, /No spec findings/);
});

test('TC-430 renderGateReport writes the tokens line after the warnings, only when usage is given', () => {
  const report = renderGateReport([], { warnings: ['one'], usage: { inputTokens: 4, outputTokens: 123, cacheReadTokens: 35229 } });
  assert.match(report, /## Warnings\n\n- one\n\nAgent tokens of the story: 4 input, 123 output, 35,229 cache read\.\n$/);
  assert.doesNotMatch(renderGateReport([], {}), /tokens/);
});

test('TC-431 renderGateReport writes the runs line after the warnings and after the tokens line when both are given', () => {
  const both = renderGateReport([], { warnings: ['one'], usage: { inputTokens: 10, outputTokens: 2 }, runStats: { total: 12, repairs: 2, failed: 3 } });
  assert.match(both, /## Warnings\n\n- one\n\nAgent tokens of the story: 10 input, 2 output\.\n\nAgent runs of the story: 12 runs, 2 repairs, 3 failed\.\n$/);
  const runsOnly = renderGateReport([], { runStats: { total: 5, repairs: 0, failed: 0 } });
  assert.match(runsOnly, /No warnings\.\n\nAgent runs of the story: 5 runs\.\n$/);
  assert.doesNotMatch(renderGateReport([], {}), /Agent runs of the story/);
});
