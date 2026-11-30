import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOrchestrator } from '../../src/engine/orchestrator.ts';
import { readyUnitOf } from '../../src/engine/tick.ts';
import { decideLead } from '../../src/lead/decide.ts';
import { buildObs } from '../builders.ts';
import { cfgOf, snapOf, storyOf } from '../lead/helpers.ts';
import { failureOf } from '../lead/helpers.ts';
import { buildRecord, makeEngine } from './helpers.ts';

test('the composition root counts the cost of the advisor run in the story record', async (t) => {
  const h = await makeEngine(t, { config: { teamLead: { advisor: 'agent' } } });
  const options = { ...h.options };
  delete options.advisor;
  const orch = await createOrchestrator(options);
  await h.addStory(buildRecord('IMPLEMENTING'));
  h.units.queue('lead-triage', { action: 'block', reason: 'The agent log shows a missing tool', report: 'Install the tool, then resume.' });
  orch.engine.sink.report(failureOf({ kind: 'agent', outcome: 'stalled', state: 'IMPLEMENTING' }));
  await orch.tick({ poll: false });
  await orch.stop();
  const saved = await h.state.load('TASK-0001');
  assert.ok(saved);
  assert.equal(saved.state, 'BLOCKED');
  assert.equal(saved.costUsd, 0.5, 'the lead-triage run of the fake unit service costs 0.5 USD');
});

test('a knowledge step is an agent unit: the budget check applies and it needs the agent and the code host', () => {
  const record = buildRecord('SPEC_DRAFTING');
  const unit = readyUnitOf({ kind: 'prepare-knowledge', storyKey: record.key, repository: 'github:yourcompany/sample', round: 1 }, { record, obs: buildObs(), agentSystem: 'claude-code', readySince: '2026-10-28T10:00:00.000Z', orphan: false });
  assert.equal(unit.agent, true);
  assert.deepEqual(unit.needs, ['claude-code', 'code-host']);
  const story = storyOf({ state: 'SPEC_DRAFTING', costUsd: 49.9 });
  const actions = decideLead(snapOf({ stories: [story], ready: [unit] }), cfgOf({ limits: { maxStoryCostUsd: 50 }, agent: { maxCostUsd: 1 } }), new Date('2026-10-28T10:00:00.000Z'));
  assert.equal(actions.some((action) => action.type === 'start'), false);
  assert.equal(actions.find((action) => action.type === 'block')?.type, 'block');
});
