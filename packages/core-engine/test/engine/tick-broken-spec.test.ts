import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { buildPartRecord, KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

async function breakSpec(h: EngineHarness): Promise<void> {
  const dir = join(h.paths.storyDir(KEY), 'spec');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'spec.json'), '{"index":');
}

const stateOf = async (h: EngineHarness): Promise<string | undefined> => (await h.state.load(KEY))?.state;

test('TC-370 a broken spec.json blocks the story with a notification, and resume and cancel still work', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('SPEC_REVIEW'));
  await breakSpec(h);
  const report = await h.orch.tick();
  assert.deepEqual(report.unreadable, []);
  assert.equal(await stateOf(h), 'BLOCKED');
  const [notice] = h.notifier.ofKind('blocked');
  assert.match(notice?.report ?? '', /spec\/spec\.json of the story cannot be read/);
  assert.ok(!(notice?.report ?? '').includes(h.workDir), 'no path of this computer goes to the tracker or a notifier');
  await h.orch.tick();
  assert.equal(h.notifier.ofKind('blocked').length, 1, 'a blocked story is not reported again');
  await h.orch.signal('resume', KEY);
  await h.orch.tick();
  await h.orch.finish();
  assert.equal(await stateOf(h), 'BLOCKED', 'the file is still broken');
  assert.equal(h.notifier.ofKind('blocked').length, 2);
  await h.orch.signal('cancel', KEY);
  await h.orch.tick();
  assert.equal(await stateOf(h), 'CANCELLED');
  await h.orch.stop();
});

test('TC-370 cancel works on a story with a broken spec.json that is not blocked yet', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'CODING', subTaskKey: 'TASK-0001-01', branch: 'ai/task-0001-01' })] }));
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
  await breakSpec(h);
  await h.orch.signal('cancel', KEY);
  const report = await h.orch.tick();
  assert.equal(await stateOf(h), 'CANCELLED');
  assert.deepEqual(report.started, []);
  assert.deepEqual(h.notifier.ofKind('blocked'), []);
  await h.orch.stop();
});
