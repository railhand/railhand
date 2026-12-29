import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { askedQuestionId, knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';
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

/** Every block of the profile gate tells how to resume and what `overrides.md` is for. */
function assertActionable(rig: Rig, reason: string): void {
  assert.match(reason, /railhand resume TASK-0001/);
  assert.match(reason, /web page/);
  assert.ok(reason.includes(join(dirOf(rig.root), 'overrides.md')));
  assert.match(reason, /optional/i);
  assert.match(reason, /never creates or edits/i);
}

/** Prepares, approves the commands and prepares again. Returns the reason of the block. */
async function approvedBlockReason(rig: Rig): Promise<string> {
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  return result.reason;
}

test('TC-535 a missing tool blocks with the resume instruction and the overrides explanation', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.java = { exitCode: 1, output: 'java: not found', timedOut: false };
  const reason = await approvedBlockReason(rig);
  assert.match(reason, /The tool java is missing or has the wrong version/);
  assertActionable(rig, reason);
});

test('TC-535 a fullCheck or install that timed out blocks with the resume instruction', async (t) => {
  for (const program of ['mvn', 'npm']) {
    const rig = await makeRig(t);
    rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ install: 'npm ci --ignore-scripts' }) }) }];
    rig.commandResults[program] = { exitCode: 1, output: 'partial', timedOut: true };
    const reason = await approvedBlockReason(rig);
    assert.match(reason, /timed out or was stopped/);
    assertActionable(rig, reason);
  }
});

test('TC-535 a check that still fails after the fix rounds names the failed command and the end of its masked log', async (t) => {
  const rig = await makeRig(t, { mask: (text) => text.replaceAll('s3cret-value', '***') });
  const lines = Array.from({ length: 40 }, (_, index) => `line ${String(index + 1)}`);
  rig.commandResults.mvn = { exitCode: 1, output: [...lines, 'token s3cret-value', 'BUILD FAILURE'].join('\n'), timedOut: false };
  rig.units.fixQueue = [
    { ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B verify' }), changeLogLine: 'fix 1' } },
    { ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B -q verify' }), changeLogLine: 'fix 2' } },
  ];
  await rig.service.prepare(REPO, STORY);
  for (let round = 0; round < 2; round += 1) {
    await approve(rig);
    assert.equal((await rig.service.prepare(REPO, STORY)).status, 'needs-approval');
  }
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /still fails after 2 fix rounds/);
  assert.match(result.reason, /mvn -B -q verify/);
  assert.match(result.reason, /BUILD FAILURE/);
  assert.match(result.reason, /token \*\*\*/);
  assert.doesNotMatch(result.reason, /s3cret-value/);
  // Only the end of the log is in the reason, not all of it.
  assert.doesNotMatch(result.reason, /line 1\n/);
  assertActionable(rig, result.reason);
});
