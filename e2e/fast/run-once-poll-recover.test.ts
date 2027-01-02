import assert from 'node:assert/strict';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStoryRecord } from '@railhand/core-testkit';
import { E2eEnv, REPO_REF } from '../harness/env.ts';
import { describeRun } from '../harness/run-cli.ts';

async function writeStory(env: E2eEnv, key: string, state: Record<string, unknown> | undefined): Promise<string> {
  const dir = join(env.mdDir, 'stories', key);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'story.md'), `---\nstatus: ready\nkey: ${key}\ntype: feature\ntitle: Story ${key}\nowner: jdoe\n---\n## Goal\n\nA story for the poll.\n`);
  if (state !== undefined) await writeFile(join(dir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
  return dir;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

test('run-once polls the tracker: a finished story is archived and a story that was accepted just before a crash gets its record', { timeout: 120_000 }, async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'feature-two-parts', config: { markdown: { archiveAfterDays: 1 } } });
  const done = buildStoryRecord({
    key: 'TASK-0001',
    state: 'DONE',
    repository: REPO_REF,
    parts: [],
    history: [{ time: '2020-01-01T09:00:00Z', to: 'DONE', reason: 'merged' }],
  });
  await writeStory(env, 'TASK-0001', done);
  // The tracker took this start (the story file has its key) but the orchestrator stopped before the first save.
  const lost = await writeStory(env, 'TASK-0002', undefined);
  const result = await env.run(['run-once']);
  assert.equal(result.code, 0, describeRun(result));
  assert.equal(await exists(join(env.mdDir, 'stories', 'TASK-0001')), false, 'the finished story left stories/');
  assert.equal(await exists(join(env.mdDir, 'archive', 'TASK-0001', 'state.json')), true, 'the finished story is in archive/');
  assert.equal(await exists(join(lost, 'state.json')), true, 'the lost story got its record');
});

test('TC-381 run-once with a broken state.json handles the other stories and ends with code 1', { timeout: 120_000 }, async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'feature-two-parts' });
  const broken = await writeStory(env, 'TASK-0001', undefined);
  await writeFile(join(broken, 'state.json'), '{ not json');
  const lost = await writeStory(env, 'TASK-0002', undefined);
  const result = await env.run(['run-once']);
  assert.equal(result.code, 1, describeRun(result));
  assert.match(result.stderr, /run-once: the state of these stories cannot be read: TASK-0001\./);
  assert.match(result.stdout, /run-once done/);
  assert.equal(await exists(join(lost, 'state.json')), true, 'the other story got its record');
});
