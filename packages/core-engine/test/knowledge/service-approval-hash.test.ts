import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { makeRig, profileText, REPO, STORY } from './service-helpers.ts';

const OTHER_STORY = { key: 'TASK-0002', owner: STORY.owner };
const approveQuestion = (questionId: string | undefined) => ({ round: 1, answers: [{ questionId: questionId ?? '', text: 'approve' }] });

test('TC-524 approve of an old question does not approve commands that changed after the question', async (t) => {
  const rig = await makeRig(t);
  const first = await rig.service.prepare(REPO, STORY);
  assert.equal(first.status, 'needs-approval');
  assert.match(first.round.questions[0]?.context ?? '', /fullCheck: mvn clean verify/);
  // Another story forces a refresh that changes fullCheck before the owner answers.
  rig.units.refreshQueue = [{ ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn deploy' }), changeLogLine: 'x' } }];
  const other = await rig.service.prepare(REPO, OTHER_STORY, { force: true });
  assert.equal(other.status, 'needs-approval');
  assert.match(other.round.questions[0]?.context ?? '', /fullCheck: mvn deploy/);
  assert.notEqual(other.round.questions[0]?.id, first.round.questions[0]?.id);
  // The owner answers the FIRST round. The commands of that round are gone, so nothing is approved.
  const stale = await rig.service.answer(REPO, STORY, approveQuestion(first.round.questions[0]?.id), STORY.owner);
  assert.equal(stale.status, 'needs-approval');
  assert.match(stale.round.questions[0]?.context ?? '', /fullCheck: mvn deploy/);
  rig.units.refreshQueue = [{ ok: true, result: { changed: false } }];
  const after = await rig.service.prepare(REPO, STORY);
  assert.equal(after.status, 'needs-approval');
  assert.equal(rig.commands.some((argv) => argv.includes('deploy')), false);
  const approvals = JSON.parse(await readFile(join(knowledgeDirOf(rig.root, REPO.name), 'approvals.json'), 'utf8')) as { approved?: unknown };
  assert.equal(approvals.approved, undefined);
});

test('TC-524 approve of the question that shows the current commands is accepted', async (t) => {
  const rig = await makeRig(t);
  const first = await rig.service.prepare(REPO, STORY);
  assert.equal(first.status, 'needs-approval');
  const answer = await rig.service.answer(REPO, STORY, approveQuestion(first.round.questions[0]?.id), STORY.owner);
  assert.equal(answer.status, 'approved');
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
});

test('TC-524 approve with a plain question ID without a hash is not accepted', async (t) => {
  const rig = await makeRig(t);
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'needs-approval');
  const answer = await rig.service.answer(REPO, STORY, approveQuestion('profile-approval'), STORY.owner);
  assert.equal(answer.status, 'needs-approval');
});

test('TC-524 approve of a question that was never asked is not accepted', async (t) => {
  const rig = await makeRig(t);
  const first = await rig.service.prepare(REPO, STORY);
  assert.equal(first.status, 'needs-approval');
  const answer = await rig.service.answer(REPO, STORY, approveQuestion(`profile-approval-${'0'.repeat(16)}`), STORY.owner);
  assert.equal(answer.status, 'needs-approval');
});
