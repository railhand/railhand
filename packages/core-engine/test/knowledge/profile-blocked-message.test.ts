import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { askedQuestionId, makeRig, REPO, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';

const dirOf = (root: string): string => knowledgeDirOf(root, REPO.name);
const approve = async (rig: Rig) => rig.service.answer(REPO, STORY, { round: 1, answers: [{ questionId: await askedQuestionId(rig), text: 'approve' }] }, STORY.owner);

async function blockedRig(t: Parameters<typeof makeRig>[0]): Promise<{ rig: Rig; reason: string }> {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: 'BUILD FAILURE', timedOut: false };
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  return { rig, reason: result.reason };
}

test('TC-535 a blocked profile explains how to resume and that overrides.md is optional', async (t) => {
  const { rig, reason } = await blockedRig(t);
  assert.match(reason, /The profile check for demo-service is blocked/);
  assert.match(reason, /no fix/);
  assert.match(reason, /railhand resume TASK-0001/);
  assert.match(reason, /web page/);
  assert.match(reason, /never creates or edits/i);
  assert.match(reason, /optional/i);
  assert.match(reason, /facts or rules/i);
  assert.match(reason, /plain Markdown/i);
  assert.match(reason, /cannot repair a failed command/i);
  assert.ok(reason.includes(join(dirOf(rig.root), 'overrides.md')));
  await assert.rejects(stat(join(dirOf(rig.root), 'overrides.md')));
});

test('TC-535 a fix-profile result that explains why it made no change is shown in the blocked reason', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: 'BUILD FAILURE', timedOut: false };
  rig.units.fixQueue = [{ ok: true, result: { changed: false, changeLogLine: 'The clone has no node_modules. Run npm ci --ignore-scripts first.' } }];
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /fix-profile did not change the profile/);
  assert.match(result.reason, /The clone has no node_modules/);
});
