import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readRunLog } from '../../src/log/run-log.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { listFiles, makeStoryFolder } from '../work/story-folder.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

const CLEANED = ['logs/run-log.jsonl', 'story-archive.tar.br', 'story.md'];

async function addStory(h: EngineHarness, key: string, state: 'DONE' | 'CANCELLED' | 'BLOCKED'): Promise<void> {
  await h.addStory(buildRecord(state, { key }));
  await makeStoryFolder(h.paths.storyDir(key));
}

test('TC-855 the orchestrator cleans a finished story and leaves the others', async (t) => {
  const h = await makeEngine(t);
  await addStory(h, 'TASK-0001', 'DONE');
  await addStory(h, 'TASK-0002', 'BLOCKED');
  const before = await listFiles(h.paths.storyDir('TASK-0002'));
  await h.orch.cleanup();
  assert.deepEqual(await listFiles(h.paths.storyDir('TASK-0001')), CLEANED);
  assert.deepEqual(await listFiles(h.paths.storyDir('TASK-0002')), before);
  assert.equal((await readRunLog(h.paths.runLog('TASK-0001'))).at(-1)?.user, 'jdoe');
});

test('TC-855 a stopped orchestrator does not clean', async (t) => {
  const h = await makeEngine(t);
  await addStory(h, 'TASK-0001', 'DONE');
  const before = await listFiles(h.paths.storyDir('TASK-0001'));
  await h.orch.stop();
  await h.orch.cleanup();
  assert.deepEqual(await listFiles(h.paths.storyDir('TASK-0001')), before);
});

test('TC-857 a cleanup request is handled in the next tick, and a wrong key goes to failed', async (t) => {
  const h = await makeEngine(t, { config: { cleanup: { enabled: false } } });
  await addStory(h, 'TASK-0001', 'CANCELLED');
  const time = h.clock.now().toISOString();
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'cleanup', args: ['TASK-0001'], user: 'asmith', time });
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'cleanup', args: ['TASK-9999'], user: 'asmith', time });
  await h.orch.tick();
  assert.deepEqual(await listFiles(h.paths.storyDir('TASK-0001')), CLEANED);
  assert.equal((await readRunLog(h.paths.runLog('TASK-0001'))).at(-1)?.user, 'asmith');
  const results = async (dir: string): Promise<string> => (await Promise.all((await listFiles(dir)).map((name) => readFile(`${dir}/${name}`, 'utf8')))).join('\n');
  assert.match(await results(h.paths.requestsDoneDir), /TASK-0001: .* -> /);
  assert.match(await results(h.paths.requestsFailedDir), /no story folder/);
});
