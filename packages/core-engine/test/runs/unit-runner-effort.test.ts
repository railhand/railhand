import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roleFile } from '../prompts/helpers.ts';
import { runPackFiles, makeRunner, VALID_AGENT_RESULT, VALID_FINDINGS, writes } from './helpers.ts';

const LEVELS = ['low', 'medium', 'high'];

/** The inputs of the runs of the units, without the runs that repair a result. */
function firstRuns(kit: Awaited<ReturnType<typeof makeRunner>>): Awaited<ReturnType<typeof makeRunner>>['agent']['inputs'] {
  return kit.agent.inputs.filter((input) => input.unit.promptId !== 'repair-result');
}

function files(): Record<string, string> {
  return { ...runPackFiles(), 'roles/quality-engineer.md': roleFile('quality-engineer', { model: 'model-q', extra: 'effort: low' }) };
}

test('TC-626 the agent gets the effort of the role: the config, the role file, then the default of the agent block', async (t) => {
  const kit = await makeRunner(t, {
    files: files(),
    capabilities: { effortLevels: LEVELS },
    config: { agent: { effort: 'medium' }, roles: { developer: { effort: 'high' } } },
    behaviors: [writes(VALID_AGENT_RESULT), writes(VALID_FINDINGS), writes(VALID_AGENT_RESULT)],
  });
  await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  await kit.runner.run(kit.input({ promptId: 'lead-triage', storyKey: 'TASK-0001', variables: { incident: 'x' } }));
  assert.deepEqual(
    firstRuns(kit).map((input) => input.effort),
    ['high', 'low', 'medium'],
  );
});

test('TC-626 the word default gives no effort, also when the agent block has one', async (t) => {
  const kit = await makeRunner(t, {
    files: files(),
    capabilities: { effortLevels: LEVELS },
    config: { agent: { effort: 'medium' }, roles: { developer: { effort: 'default' } } },
    behaviors: [writes(VALID_AGENT_RESULT)],
  });
  await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  assert.equal('effort' in (kit.agent.inputs[0] ?? {}), false);
});

test('TC-626 an agent without effort levels gets no effort, and the run log has the effort that was used', async (t) => {
  const none = await makeRunner(t, { files: files(), config: { agent: { effort: 'medium' } }, behaviors: [writes(VALID_AGENT_RESULT)] });
  await none.runner.run(none.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  assert.equal('effort' in (none.agent.inputs[0] ?? {}), false);
  const kit = await makeRunner(t, { files: files(), capabilities: { effortLevels: LEVELS }, config: { agent: { effort: 'medium' } }, behaviors: [writes(VALID_AGENT_RESULT)] });
  await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  const started = (await kit.events()).find((event) => event.kind === 'agent-run');
  assert.equal(started?.effort, 'medium');
  const quiet = (await none.events()).find((event) => event.kind === 'agent-run');
  assert.equal('effort' in (quiet ?? {}), false);
});

test('TC-626 the model of the agent block is the last default, and a role can ask for the model of the agent with the word default', async (t) => {
  const kit = await makeRunner(t, {
    files: files(),
    config: { agent: { model: 'all-model' }, roles: { developer: { model: 'default' } } },
    behaviors: [writes(VALID_AGENT_RESULT), writes(VALID_FINDINGS), writes(VALID_AGENT_RESULT)],
  });
  await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  await kit.runner.run(kit.input({ promptId: 'lead-triage', storyKey: 'TASK-0001', variables: { incident: 'x' } }));
  assert.deepEqual(
    firstRuns(kit).map((input) => input.model),
    [undefined, 'model-q', 'all-model'],
  );
});
