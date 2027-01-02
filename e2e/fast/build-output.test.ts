import assert from 'node:assert/strict';
import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { runGit } from '@railhand/core-testkit';
import { assertAllStepsUsed } from '../harness/agent-steps.ts';
import { E2eEnv } from '../harness/env.ts';
import { drive, finishDrive, newDriveState } from '../harness/flow.ts';
import { describeRun } from '../harness/run-cli.ts';
import { pickKeys, readExpected, snapshotOf } from '../harness/snapshot.ts';
import { names, partOf, readRecord, storyDirOf } from '../harness/story.ts';
import { assertNotStuck } from '../harness/stuck.ts';

/** The texts of the tracker messages of a story. */
async function messagesOf(env: E2eEnv, key: string): Promise<string> {
  const dir = join(storyDirOf(env, key), 'messages');
  return (await Promise.all((await names(dir)).map((name) => readFile(join(dir, name), 'utf8')))).join('\n');
}

/** The story file that each agent run got after the resume, by the folder of the run. */
async function resumedStories(env: E2eEnv, key: string): Promise<Map<string, string>> {
  const root = join(env.workDir, 'stories', key);
  const found = new Map<string, string>();
  for (const path of await readdir(root, { recursive: true })) {
    if (path.endsWith('story-after-resume.md')) found.set(path.replaceAll('\\', '/'), await readFile(join(root, path), 'utf8'));
  }
  return found;
}

test('TC-455 a test leaves a file that git does not ignore: the block names it, and a requirement of the person works after resume (AC-408.9 to AC-408.11)', { timeout: 300_000 }, async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'build-output', config: { teamLead: { advisor: 'none' } } });
  const expected = (await readExpected(env)) as { blockedFile: string; requirement: string; snapshot: Record<string, unknown> };
  const first = await drive(env, { policy: { answers: [] }, until: (record) => partOf(record, 1)?.state === 'BLOCKED' });
  await assertNotStuck(env, first, 'the part must be blocked');
  const key = first.key ?? '';
  // The person reads the message in the tracker and the notification on the console: which file, which rule, and what to do.
  const report = await messagesOf(env, key);
  assert.match(report, new RegExp(`Gate 5 \\(Safety\\) FAILED: touches: ${expected.blockedFile} is not in the touches of part 1`));
  assert.match(report, new RegExp(`add a requirement to the story ${key}`));
  assert.match(report, new RegExp(`railhand resume ${key}`));
  const output = first.runs.map((run) => run.result.stdout).join('');
  assert.match(output, /Do: {3}Gate 5: files outside the plan\. Read the report, then resume or cancel the story/);
  assert.equal((await resumedStories(env, key)).size, 0);
  // The person adds the requirement to the story file and resumes.
  await appendFile(join(storyDirOf(env, key), 'story.md'), `\n- ${expected.requirement}\n`);
  const resumed = await env.run(['resume', key]);
  assert.equal(resumed.code, 0, describeRun(resumed));
  const rest = await finishDrive(env, { policy: { answers: [] } }, { ...newDriveState(), key });
  await assertNotStuck(env, rest, 'the story must end after the resume');
  assert.equal((await readRecord(env, key))?.state, 'DONE');
  // The fix run of the code got the new requirement.
  const fixStory = [...(await resumedStories(env, key))].find(([path]) => path.includes('fix-gate'))?.[1] ?? '';
  assert.ok(fixStory.includes(expected.requirement), 'the fix run reads the requirement');
  const snapshot = await snapshotOf(env, key);
  assert.deepEqual(pickKeys(snapshot, expected.snapshot), expected.snapshot);
  assert.equal(snapshot.files.includes(expected.blockedFile), false, 'the file of the test is not committed');
  assert.match(await runGit(['show', 'main:.gitignore'], { cwd: env.bare }), /^out\/$/m);
  await assertAllStepsUsed(env);
});
