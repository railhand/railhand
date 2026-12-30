import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStoryRecord } from '@railhand/core-testkit';
import { assertNoAgentRun } from '../../harness/agent-steps.ts';
import { REPO_REF } from '../../harness/env.ts';
import { E2eEnv } from '../../harness/env.ts';
import { describeRun } from '../../harness/run-cli.ts';

/** The most time that an idle run may take (AC-N12.1, NFR-12). */
const LIMIT_MS = 5000;
const STORIES = 50;

/** Writes the folder of one story that waits for the answers of a person, like the files that a real run leaves. */
async function writeWaitingStory(env: E2eEnv, number: number): Promise<void> {
  const key = `TASK-${String(number).padStart(4, '0')}`;
  const dir = join(env.mdDir, 'stories', key);
  await mkdir(join(dir, 'questions'), { recursive: true });
  const marker = `railhand:${key}:round-1`;
  const record = buildStoryRecord({
    key,
    state: 'NEEDS_REFINEMENT',
    stateBefore: 'ANALYZING',
    repository: REPO_REF,
    handled: { commentIds: [`railhand:${key}:knowledge-ready`, marker], fileHashes: {} },
    due: [],
    parts: [],
    history: [{ time: '2026-10-28T09:00:00Z', to: 'ANALYZING', reason: 'start' }],
  });
  await writeFile(join(dir, 'state.json'), `${JSON.stringify(record, null, 2)}\n`);
  await writeFile(join(dir, 'story.md'), `---\nstatus: ready\nkey: ${key}\ntype: feature\ntitle: Story ${String(number)}\nowner: jdoe\n---\n## Goal\n\nWait for the answers of a person.\n`);
  await writeFile(join(dir, 'questions', 'round-01.md'), `---\nkey: ${key}\nround: 1\nstatus: open\ncreated: 2026-10-28T09:00:00Z\nmarker: ${marker}\n---\n# ${key}: questions, round 1\n\n## Q1. Which currency?\nContext: The story does not say.\n- A (recommended): EUR\n\nAnswer:\n`);
}

/** NFR-12 is measured on a Linux runner. Another system skips the test with this reason. `RAILHAND_E2E_IDLE_ANYWHERE=1` runs it anyway, for a developer. */
const SKIP_REASON = 'The limit of 5 seconds is for a GitHub-hosted Linux runner (AC-N12.1, NFR-12). This system is not Linux';

test('TC-2216 run-once with 50 tracked stories and no due work exits with 0 in at most 5 seconds', { timeout: 120_000 }, async (t) => {
  if (process.platform !== 'linux' && process.env.RAILHAND_E2E_IDLE_ANYWHERE !== '1') {
    t.skip(SKIP_REASON);
    return;
  }
  const env = await E2eEnv.create(t, { scenario: 'feature-two-parts' });
  for (let number = 1; number <= STORIES; number += 1) await writeWaitingStory(env, number);
  // A first run reads the folders, makes the files of the work folder and the clone. The measured run is an idle run after it.
  const warm = await env.run(['run-once']);
  assert.equal(warm.code, 0, describeRun(warm));
  const started = Date.now();
  const result = await env.run(['run-once']);
  const elapsed = Date.now() - started;
  assert.equal(result.code, 0, describeRun(result));
  assert.match(result.stdout, /Stories: TASK-0001/, 'the stories were tracked');
  await assertNoAgentRun(env);
  assert.ok(elapsed <= LIMIT_MS, `an idle run took ${String(elapsed)} ms, the limit is ${String(LIMIT_MS)} ms`);
});
