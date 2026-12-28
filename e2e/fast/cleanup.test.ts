import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { E2eEnv } from '../harness/env.ts';
import { drive } from '../harness/flow.ts';
import { readRunLog } from '../harness/story.ts';
import { assertNotStuck } from '../harness/stuck.ts';
import { FEATURE_POLICY } from './policies.ts';

/** The files below a folder, with `/`. */
async function filesBelow(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/')).sort();
}

test('TC-2223 a feature story with the cleanup on runs to DONE, keeps no agent.log and its files can be unpacked', { timeout: 300_000 }, async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'feature-two-parts', config: { cleanup: { enabled: true } } });
  const result = await drive(env, { policy: FEATURE_POLICY() });
  await assertNotStuck(env, result, 'the story must end by itself');
  const key = result.key ?? '';
  assert.equal(result.record?.state, 'DONE');
  assert.deepEqual(await filesBelow(join(env.workDir, 'stories', key)), ['logs/run-log.jsonl', 'story-archive.tar.br', 'story.md']);
  const [event] = (await readRunLog(env, key)).filter((entry) => entry.kind === 'cleanup');
  assert.ok(Number(event?.deletedLogs) > 0, 'the story had agent logs');
  const unpack = await env.run(['cleanup', 'unpack', key]);
  assert.equal(unpack.code, 0, unpack.stderr);
  const unpacked = await filesBelow(join(env.workDir, 'unpacked', key));
  assert.ok(unpacked.some((name) => name.endsWith('/result.json')), unpacked.join(', '));
  assert.ok(!unpacked.some((name) => name.endsWith('agent.log')), 'no log is in the archive');
});
