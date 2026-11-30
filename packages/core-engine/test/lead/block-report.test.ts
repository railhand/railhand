import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideLead } from '../../src/lead/decide.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';
import { decide } from '../../src/workflow/decide.ts';
import { buildCfg } from '../builders.ts';
import { must, NOW } from '../workflow/helpers.ts';
import { obsWith, part, partGates, report, storyWith } from '../workflow/parts-helpers.ts';
import { buildObs, buildRecord, buildSpec, readyRecord } from '../builders.ts';
import { failureOf, snapOf } from './helpers.ts';
import { makeLeadHarness } from './harness.ts';

const PARTS = ['Goal and step', 'What is already done outside', 'Why it stopped', 'Proposed next step (a proposal', 'What you can do'];

function assertFiveParts(text: string): void {
  for (const heading of PARTS) assert.ok(text.includes(heading), `the report has "${heading}"`);
  assert.match(text, /railhand resume/);
  assert.match(text, /railhand cancel/);
}

test('the report of an advisor cannot replace the template: the advisor text is the proposal and the five parts stay', async (t) => {
  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'), { config: { teamLead: { advisor: 'agent' } } });
  h.fake.queue({ action: 'block', reason: 'unclear', report: 'Short advisor text only.' });
  const record = await h.record();
  const failure = failureOf({ kind: 'agent', outcome: 'stalled', state: 'IMPLEMENTING', logExcerpt: 'error: agent stalled' });
  const story = leadStoryOf(record, { outcomes: [], pending: [], extraFailures: [failure], events: await h.log() });
  await h.run(decideLead(snapOf({ stories: [story] }), h.cfg, h.clock.now()));
  const text = h.notifier.ofKind('blocked')[0]?.report ?? '';
  assertFiveParts(text);
  assert.match(text, /Short advisor text only\./);
  assert.match(text, /error: agent stalled/);
});

test('the block of a part by the workflow (limit of the fix rounds) has the five parts', () => {
  const failed = [report(3, 'FAILED', { command: 'mvn test' })];
  const counters = { gateRounds: 3, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 };
  const record = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'GATES', counters })]);
  const actions = decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', failed, 4)] }), buildCfg(), NOW);
  const text = must(actions, 'notify').notification.report ?? '';
  assertFiveParts(text);
  assert.match(text, /Gate 3 still failed after 3 fix rounds/);
  assert.match(text, /TASK-0001-01/);
});

test('the block of a story by the workflow has the five parts and the title of the issue', () => {
  const record = readyRecord('SPEC_REVIEW');
  const obs = buildObs({ review: { decision: 'approved', comments: [] }, spec: buildSpec({ parts: [] }) });
  obs.issue = { ...(obs.issue ?? { text: '', isFinal: false, type: 'Story' }), title: 'Add a health endpoint' };
  const actions = decide(record, obs, buildCfg(), NOW);
  const text = must(actions, 'notify').notification.report ?? '';
  assertFiveParts(text);
  assert.match(text, /Add a health endpoint/);
  assert.match(text, /no parts/);
});

test('TC-733 the report of a block uses the mode of the run, in the workflow and in the Team Lead', async (t) => {
  const failed = [report(3, 'FAILED', { command: 'mvn test' })];
  const counters = { gateRounds: 3, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 };
  const record = storyWith('IMPLEMENTING', [part(1, 'FIXING', { stateBefore: 'GATES', counters })]);
  const cfg = buildCfg({ mode: 'github-actions' });
  const text = must(decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', failed, 4)] }), cfg, NOW), 'notify').notification.report ?? '';
  assert.match(text, /Run workflow/);
  assert.doesNotMatch(text, /computer where the orchestrator runs/);

  const h = await makeLeadHarness(t, buildRecord('IMPLEMENTING'), { config: { teamLead: { advisor: 'agent' } }, mode: 'service' });
  h.fake.queue({ action: 'block', reason: 'unclear', report: 'Short advisor text only.' });
  const failure = failureOf({ kind: 'agent', outcome: 'stalled', state: 'IMPLEMENTING', logExcerpt: 'error: agent stalled' });
  const story = leadStoryOf(await h.record(), { outcomes: [], pending: [], extraFailures: [failure], events: await h.log() });
  await h.run(decideLead(snapOf({ stories: [story] }), h.cfg, h.clock.now()));
  assert.match(h.notifier.ofKind('blocked')[0]?.report ?? '', /kubectl exec/);
});
