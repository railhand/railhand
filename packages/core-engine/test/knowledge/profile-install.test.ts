import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseProfileFacts } from '../../src/engine/profile-service.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, askedQuestionId, knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';

const dirOf = (root: string): string => knowledgeDirOf(root, REPO.name);
const approve = async (rig: Rig, text = 'approve') => rig.service.answer(REPO, STORY, { round: 1, answers: [{ questionId: await askedQuestionId(rig), text }] }, STORY.owner);

test('TC-533 commands.install runs after approval and before fullCheck, then is not run again for the verified profile', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ install: 'npm ci --ignore-scripts' }) }) }];
  const first = await rig.service.prepare(REPO, STORY);
  assert.equal(first.status, 'needs-approval');
  assert.match(first.round.questions[0]?.context ?? '', /- install: npm ci --ignore-scripts/);
  assert.equal(rig.commands.length, 0);

  const ready = await approveAndPrepare(rig);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(rig.commands.map((argv) => argv.join(' ')), ['java -version', 'npm ci --ignore-scripts', 'mvn clean verify']);
  assert.match(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8'), /verified: true/);

  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
  assert.equal(rig.commands.filter((argv) => argv[0] === 'npm').length, 1);
});

test('TC-533 a profile without commands.install keeps the old command order', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  const ready = await approveAndPrepare(rig);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(rig.commands.map((argv) => argv.join(' ')), ['java -version', 'mvn clean verify']);
});

test('TC-533 the owner can add commands.install in the change answer', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  const changed = await approve(rig, 'change\ninstall: npm ci --ignore-scripts');
  assert.equal(changed.status, 'needs-approval');
  assert.match(changed.round.questions[0]?.context ?? '', /install: npm ci --ignore-scripts/);
  assert.match(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8'), /install: npm ci --ignore-scripts/);
  assert.equal((await approve(rig)).status, 'approved');
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
  assert.deepEqual(rig.commands.map((argv) => argv.join(' ')), ['java -version', 'npm ci --ignore-scripts', 'mvn clean verify']);
  assert.equal(parseProfileFacts(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8')).gate.commands.install, 'npm ci --ignore-scripts');
});

test('TC-534 a failed install goes to fix-profile, does not run fullCheck, and a fixed command needs a new approval', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ install: 'npm ci --ignore-scripts' }) }) }];
  rig.commandResults.npm = { exitCode: 1, output: 'npm ERR! missing lockfile', timedOut: false };
  rig.units.fixQueue = [{ ok: true, result: { changed: true, content: profileText({ install: 'npm install' }), changeLogLine: 'The repository has no lockfile' } }];
  await rig.service.prepare(REPO, STORY);
  await approve(rig);

  const second = await rig.service.prepare(REPO, STORY);
  assert.equal(second.status, 'needs-approval');
  assert.match(second.round.questions[0]?.context ?? '', /install: npm install/);
  const fix = rig.units.calls.find((entry) => entry.unit === 'fix');
  assert.equal(fix?.call.variables.failedCommand, 'npm ci --ignore-scripts');
  assert.match(fix.call.variables.logExcerpt ?? '', /missing lockfile/);
  assert.equal(rig.commands.some((argv) => argv[0] === 'mvn'), false);

  rig.commandResults.npm = { exitCode: 0, output: '', timedOut: false };
  assert.equal((await approve(rig)).status, 'approved');
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
  assert.deepEqual(rig.commands.slice(-2).map((argv) => argv.join(' ')), ['npm install', 'mvn clean verify']);
});

test('TC-534 a failed install with no profile change blocks the story before fullCheck', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ install: 'npm ci --ignore-scripts' }) }) }];
  rig.commandResults.npm = { exitCode: 1, output: 'install failed', timedOut: false };
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  assert.equal(rig.units.count('fix'), 1);
  assert.equal(rig.commands.some((argv) => argv[0] === 'mvn'), false);
});

test('TC-534 an install that timed out or was stopped blocks without a fix-profile round', async (t) => {
  for (const result of [{ exitCode: 1, output: 'partial', timedOut: true }, { exitCode: -1, output: '', timedOut: false }]) {
    const rig = await makeRig(t);
    rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ install: 'npm ci --ignore-scripts' }) }) }];
    rig.commandResults.npm = result;
    await rig.service.prepare(REPO, STORY);
    await approve(rig);
    const blocked = await rig.service.prepare(REPO, STORY);
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.reason, /timed out or was stopped/);
    assert.equal(rig.units.count('fix'), 0);
    assert.equal(rig.commands.some((argv) => argv[0] === 'mvn'), false);
  }
});
