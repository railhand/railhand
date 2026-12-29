import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { LeadDecision } from '@railhand/core-api';
import { buildIncident, checkAdvice, reviewAdvice, AgentAdvisor, NoneAdvisor, renderIncident } from '../../src/lead/advisor.ts';
import { leadHintFor } from '../../src/lead/apply-decision.ts';
import { Masker } from '../../src/log/mask.ts';
import type { UnitService } from '../../src/engine/services.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { NOW, cfgOf, failureOf, storyOf } from './helpers.ts';

const counters = { fixRounds: 0, adviceCalls: 1, transientRetries: 0, restarts: 0, replans: 0 };
const decision = (patch: Partial<LeadDecision>): LeadDecision => ({ action: 'retry', reason: 'r', report: 'rep', ...patch });

test('TC-708 a retry after the last fix round becomes block', () => {
  const cfg = cfgOf({ limits: { maxFixRounds: 3 } });
  assert.equal(checkAdvice(decision({}), failureOf(), { ...counters, fixRounds: 3 }, cfg).action, 'block');
  assert.equal(checkAdvice(decision({}), failureOf(), { ...counters, fixRounds: 2 }, cfg).action, 'retry');
});

test('TC-719 replan without planProblem becomes block, and a wait of 90 minutes is cut to 60', () => {
  const cfg = cfgOf();
  assert.equal(checkAdvice(decision({ action: 'replan' }), failureOf(), counters, cfg, NOW).action, 'block');
  const withProblem = failureOf({ planProblem: { reason: 'x', missing: [] } });
  assert.equal(checkAdvice(decision({ action: 'replan' }), withProblem, counters, cfg, NOW).action, 'replan');
  const wait = checkAdvice(decision({ action: 'wait', waitUntil: new Date(NOW.getTime() + 90 * 60_000).toISOString() }), failureOf(), counters, cfg, NOW);
  assert.equal(wait.action, 'wait');
  assert.equal(wait.waitUntil, new Date(NOW.getTime() + 60 * 60_000).toISOString());
});

test('a replan after the last allowed replan becomes block with the rule LEAD-LIMIT', () => {
  const cfg = cfgOf({ limits: { maxFixRounds: 3 } });
  const failure = failureOf({ planProblem: { reason: 'x', missing: [] } });
  assert.equal(checkAdvice(decision({ action: 'replan' }), failure, { ...counters, replans: 2 }, cfg, NOW).action, 'replan');
  assert.equal(checkAdvice(decision({ action: 'replan' }), failure, { ...counters, replans: 3 }, cfg, NOW).action, 'block');
  assert.equal(reviewAdvice(decision({ action: 'replan' }), failure, { ...counters, replans: 3 }, cfg, NOW).rule, 'LEAD-LIMIT');
});

test('a retry-with-hint without a hint becomes block, and a wait without a time gets a default', () => {
  const cfg = cfgOf();
  assert.equal(checkAdvice(decision({ action: 'retry-with-hint' }), failureOf(), counters, cfg).action, 'block');
  assert.equal(checkAdvice(decision({ action: 'retry-with-hint', hint: 'use the other file' }), failureOf(), counters, cfg).action, 'retry-with-hint');
  assert.ok(checkAdvice(decision({ action: 'wait' }), failureOf(), counters, cfg, NOW).waitUntil);
});

function fakeUnits(result: () => Promise<UnitResult>, seen: UnitInput[] = []): UnitService {
  return {
    run(input) {
      seen.push(input);
      return result();
    },
  };
}

test('TC-717 advisor none blocks, and an agent advisor that fails rejects', async () => {
  const incident = buildIncident(failureOf(), { counters, story: storyOf(), cfg: cfgOf(), mask: (t) => t });
  assert.equal((await new NoneAdvisor().advise(incident)).action, 'block');
  const failed: UnitResult = { ok: false, unitId: 'u', promptId: 'lead-triage', runDir: '/x', error: new OrchError('agent', 'timed out'), outcome: 'timeout', costUsd: 0, runs: 1 };
  const advisor = new AgentAdvisor(fakeUnits(() => Promise.resolve(failed)), { maxLogLines: 200, baseDirOf: () => '/x' });
  await assert.rejects(advisor.advise(incident, new AbortController().signal), /timed out/);
  const invalid: UnitResult = { ok: true, unitId: 'u', promptId: 'lead-triage', outputSchema: 'lead-decision', runDir: '/x', result: { nonsense: true }, costUsd: 0, repaired: false, runs: 1 };
  const bad = new AgentAdvisor(fakeUnits(() => Promise.resolve(invalid)), { maxLogLines: 200, baseDirOf: () => '/x' });
  await assert.rejects(bad.advise(incident, new AbortController().signal), /not valid/);
});

test('TC-718 the incident has at most 200 log lines and the token is masked', async () => {
  const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
  const log = Array.from({ length: 1000 }, (_, i) => `line ${String(i)} ${i === 999 ? token : ''}`).join('\n');
  const masker = new Masker();
  const mask = (text: string): string => masker.mask(text);
  const incident = buildIncident(failureOf({ logExcerpt: log }), { counters, story: storyOf(), cfg: cfgOf(), mask });
  assert.ok(incident.logExcerpt.split('\n').length <= 200);
  assert.ok(!incident.logExcerpt.includes(token));
  const seen: UnitInput[] = [];
  const ok: UnitResult = { ok: true, unitId: 'u', promptId: 'lead-triage', outputSchema: 'lead-decision', runDir: '/x', result: { action: 'retry', reason: 'r', report: 'x' }, costUsd: 0, repaired: false, runs: 1 };
  const advisor = new AgentAdvisor(fakeUnits(() => Promise.resolve(ok), seen), { maxLogLines: 200, baseDirOf: () => '/story', mask });
  const raw = { ...incident, logExcerpt: log };
  assert.equal((await advisor.advise(raw, new AbortController().signal)).action, 'retry');
  const text = seen[0]?.variables.incident ?? '';
  assert.ok(!text.includes(token));
  assert.ok(text.split('\n').length < 230);
  assert.equal(seen[0]?.promptId, 'lead-triage');
  assert.ok(renderIncident(raw, { maxLogLines: 5, mask }).split('\n').length < 30);
});

test('the incident lists the allowed actions and the last decisions of the unit', () => {
  const story = storyOf({ decisions: [{ time: NOW.toISOString(), unit: 'TASK-0001:fix-spec:1', rule: 'ai', action: 'retry', reason: 'first try' }] });
  const incident = buildIncident(failureOf({ unitId: 'TASK-0001:fix-spec:2', planProblem: { reason: 'p', missing: ['a'] } }), { counters, story, cfg: cfgOf(), mask: (t) => t });
  assert.ok(incident.allowedActions.includes('replan'));
  assert.deepEqual(incident.allowedActions, ['retry', 'retry-with-hint', 'replan', 'wait', 'block']);
  assert.equal(incident.lastDecisions.length, 1);
  assert.deepEqual(buildIncident(failureOf(), { counters: { ...counters, fixRounds: 3 }, story, cfg: cfgOf(), mask: (t) => t }).allowedActions, ['block']);
});

test('leadHintFor gives the hint to the run after the failed run only', () => {
  const record = { decisions: [{ time: NOW.toISOString(), unit: 'TASK-0001:fix-spec:2', rule: 'ai', action: 'retry-with-hint' as const, reason: 'r', hint: 'read the file first' }] };
  assert.equal(leadHintFor(record, 'TASK-0001:fix-spec:3'), 'read the file first');
  assert.equal(leadHintFor(record, 'TASK-0001:fix-spec:4'), undefined);
});

test('TC-718 a secret of more lines that the line cut of the log divides is masked first', () => {
  const secret = 'key-line-one-aaaa\nkey-line-two-bbbb\nkey-line-three-cccc';
  const masker = new Masker();
  masker.register(secret);
  const mask = (text: string): string => masker.mask(text);
  const cfg = cfgOf();
  // One line more than the limit, so the cut removes the first line of the secret.
  const log = [secret, ...Array.from({ length: cfg.maxLogLines - 2 }, (_, i) => `line ${String(i)}`)].join('\n');
  const incident = buildIncident(failureOf({ logExcerpt: log }), { counters, story: storyOf(), cfg, mask });
  const rendered = renderIncident({ ...incident, logExcerpt: log }, { maxLogLines: cfg.maxLogLines, mask });
  for (const text of [incident.logExcerpt, rendered]) {
    assert.ok(!text.includes('key-line-two'));
    assert.match(text, /\*\*\*/);
  }
});
