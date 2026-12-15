import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertAllStepsUsed } from '../harness/agent-steps.ts';
import { E2eEnv } from '../harness/env.ts';
import { drive } from '../harness/flow.ts';
import { pickKeys, readExpected, snapshotOf } from '../harness/snapshot.ts';
import { names, readRunLog, storyDirOf } from '../harness/story.ts';
import { assertNotStuck } from '../harness/stuck.ts';

test('TC-2202 a bug story has the spec sections of a bug, the Developer run lists bug-fix-test-first and the pull request is opened', { timeout: 300_000 }, async (t) => {
  const env = await E2eEnv.create(t, { scenario: 'bug-fix' });
  const expected = (await readExpected(env)) as { snapshot: Record<string, unknown>; specSections: string[]; developerSkill: string };
  // The person does not merge, so the story waits for the human review of its pull request.
  const result = await drive(env, { policy: { answers: [], merge: false }, until: (record) => record?.state === 'HUMAN_REVIEW' });
  await assertNotStuck(env, result, 'the story must reach the human review');
  const key = result.key ?? '';
  assert.deepEqual(pickKeys(await snapshotOf(env, key), expected.snapshot), expected.snapshot);
  // The spec of the part has the four sections of a bug fix (AC-319.1).
  const specFiles = (await names(join(storyDirOf(env, key), 'spec'))).filter((name) => /^\d\d-.*\.md$/.test(name));
  assert.equal(specFiles.length, 1);
  const spec = await readFile(join(storyDirOf(env, key), 'spec', specFiles[0] ?? ''), 'utf8');
  for (const section of expected.specSections) assert.match(spec, new RegExp(`^## ${section}\\s*$`, 'm'), `the spec has the section ${section}`);
  assert.doesNotMatch(spec, /^## API Endpoints/m, 'a bug spec has no feature sections');
  // The run log lists the skills of each agent run. The Developer run of the bug story has the skill of the bug fix.
  const runs = (await readRunLog(env, key)).filter((event) => event.kind === 'agent-run');
  const developer = runs.find((event) => event.promptId === 'implement-part');
  assert.ok(developer !== undefined, 'the Developer run is in the run log');
  const skills = (developer.skills as { name: string }[]).map((skill) => skill.name);
  assert.ok(skills.includes(expected.developerSkill), `the Developer run lists ${expected.developerSkill}, it lists ${skills.join(', ')}`);
  assert.ok(skills.includes('code-smells'), 'the skills of the role stay');
  // The pull request is open and stays a draft (AC-314.1): the part waits for the human review.
  const [pr] = (await snapshotOf(env, key)).pullRequests;
  assert.equal(pr?.state, 'open');
  await assertAllStepsUsed(env);
});
