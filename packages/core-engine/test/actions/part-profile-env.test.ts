import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSpec } from '../builders.ts';
import { setupStory, partOf, KEY } from './part-setup.ts';

test('TC-606 the Developer run of a part gets the profile env of the repository', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)]);
  h.profiles.envValue = { JAVA_HOME: '/opt/jdk21' };
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  h.units.queue('implement-part', { summary: 'done', changedFiles: [], notes: [] });
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'implement-part', round: 1, partNumber: 1, partCounter: 'gateRounds', ref: 'x' }]);
  assert.deepEqual(h.units.inputs.at(-1)?.profileEnv, { JAVA_HOME: '/opt/jdk21' });
});
