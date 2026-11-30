import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDocument } from '../../src/knowledge/frontmatter.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, askedQuestionId, knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';

const EXTRA = { modules: ['.', 'api'], ownerNote: 'added by a person', coverageFormat: 'jacoco' };

async function profileData(rig: Rig): Promise<Record<string, unknown>> {
  const text = await readFile(join(knowledgeDirOf(rig.root, REPO.name), 'profile.md'), 'utf8');
  return parseDocument(text)?.data ?? {};
}

test('refresh-knowledge keeps the front matter keys that the agent left out', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, EXTRA) }) }];
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  assert.deepEqual((await profileData(rig)).modules, ['.', 'api']);
  rig.clock.advance(8 * 86_400_000);
  const rewritten = profileText({ lint: 'mvn -B checkstyle:check' });
  rig.units.refreshQueue = [(call) => ({ ok: true, result: call.variables.currentFile?.includes('kind: profile') === true ? { changed: true, content: rewritten, changeLogLine: 'lint added' } : { changed: false } })];
  await rig.service.prepare(REPO, STORY);
  const data = await profileData(rig);
  assert.deepEqual(data.modules, ['.', 'api']);
  assert.equal(data.ownerNote, 'added by a person');
  assert.equal(data.coverageFormat, 'jacoco');
  assert.equal((data.commands as Record<string, string>).lint, 'mvn -B checkstyle:check');
});

test('a key that the agent writes again keeps the new value, and commands the agent drops stay dropped', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, EXTRA) }) }];
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  rig.clock.advance(8 * 86_400_000);
  const rewritten = profileText({}, { modules: ['.'] }).replace('  lint: ""\n', '');
  rig.units.refreshQueue = [(call) => ({ ok: true, result: call.variables.currentFile?.includes('kind: profile') === true ? { changed: true, content: rewritten, changeLogLine: 'modules' } : { changed: false } })];
  await rig.service.prepare(REPO, STORY);
  const data = await profileData(rig);
  assert.deepEqual(data.modules, ['.']);
  assert.equal(data.ownerNote, 'added by a person');
});

test('fix-profile keeps the front matter keys that the agent left out', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, EXTRA) }) }];
  rig.commandResults.mvn = { exitCode: 1, output: 'BUILD FAILURE', timedOut: false };
  rig.units.fixQueue = [{ ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B verify' }), changeLogLine: 'fix 1' } }];
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'needs-approval');
  await rig.service.answer(REPO, STORY, { round: 1, answers: [{ questionId: await askedQuestionId(rig), text: 'approve' }] }, STORY.owner);
  await rig.service.prepare(REPO, STORY);
  const data = await profileData(rig);
  assert.equal((data.commands as Record<string, string>).fullCheck, 'mvn -B verify');
  assert.deepEqual(data.modules, ['.', 'api']);
  assert.equal(data.ownerNote, 'added by a person');
});
