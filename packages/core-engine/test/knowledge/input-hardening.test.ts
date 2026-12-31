import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseAnswer } from '../../src/knowledge/approval.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { matchesExpect } from '../../src/knowledge/profile-check.ts';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import { makeRepo } from '../actions/evil-checkout.ts';
import { knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';

test('an approval answer with a note line such as "Note: ok" is still an approval', () => {
  assert.deepEqual(parseAnswer('approve\nNote: ok'), { kind: 'approve' });
  assert.deepEqual(parseAnswer('Approve. Reason: the build is the same'), { kind: 'approve' });
  assert.deepEqual(parseAnswer('change\nfullCheck: mvn -B verify'), { kind: 'change', commands: { fullCheck: 'mvn -B verify' } });
  assert.deepEqual(parseAnswer('approve\nfullCheck: mvn -B verify'), { kind: 'change', commands: { fullCheck: 'mvn -B verify' } });
  assert.deepEqual(parseAnswer('fullChek: mvn'), { kind: 'change', commands: { fullChek: 'mvn' } });
  assert.deepEqual(parseAnswer('maybe'), { kind: 'unknown' });
});

test('a tool expect text that could take very long as a regular expression is compared as plain text', () => {
  assert.equal(matchesExpect('version "21', 'openjdk version "21.0.4"'), true);
  assert.equal(matchesExpect('^openjdk', 'openjdk 21'), true);
  const evil = '(a+)+$';
  const started = Date.now();
  assert.equal(matchesExpect(evil, `${'a'.repeat(40)}!`), false);
  assert.ok(Date.now() - started < 1000);
  assert.equal(matchesExpect(evil, `x ${evil} y`), true);
  assert.equal(matchesExpect('a'.repeat(500), 'a'.repeat(500)), true);
});

test('a technology name that is not a plain name writes no file outside best-practices', async (t) => {
  const rig = await makeRig(t);
  const profile = profileText({}, { technologies: [{ name: '../overrides', version: '1.0' }, { name: 'spring-boot', version: '4.1.3' }] });
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile }) }];
  rig.provider.files.set('../overrides/common.md', '---\nupdated: 2026-10-02\n---\n## Rules\n');
  const result = await rig.service.prepare(REPO, STORY);
  assert.notEqual(result.status, 'blocked');
  const names = await readdir(knowledgeDirOf(rig.root, REPO.name));
  assert.equal(names.includes('overrides.md'), false);
  assert.deepEqual(await readdir(join(knowledgeDirOf(rig.root, REPO.name), 'best-practices')), ['spring-boot.md']);
});

test('a commit name that looks like a git option is not given to git', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t);
  const target = join(repo.markers, 'pwned.txt');
  const history = await createSourceGit().history(repo.checkout, `--output=${target}`, 'HEAD', ['a.txt']);
  assert.match(history.log, /not available/);
  assert.equal(await stat(target).then(() => true, () => false), false);
});

test('TC-525 the option letters of the question are an answer: A approves, B changes', () => {
  assert.deepEqual(parseAnswer('A'), { kind: 'approve' });
  assert.deepEqual(parseAnswer('a'), { kind: 'approve' });
  assert.deepEqual(parseAnswer('A: the build is the same'), { kind: 'approve' });
  assert.deepEqual(parseAnswer('B\nfullCheck: mvn -B verify'), { kind: 'change', commands: { fullCheck: 'mvn -B verify' } });
  assert.deepEqual(parseAnswer('B: fullCheck: mvn -B verify'), { kind: 'change', commands: { fullCheck: 'mvn -B verify' } });
  assert.deepEqual(parseAnswer('B'), { kind: 'unknown' });
  assert.deepEqual(parseAnswer('build: ./gradlew build'), { kind: 'change', commands: { build: './gradlew build' } });
  assert.deepEqual(parseAnswer('C: other'), { kind: 'unknown' });
});

test('a text that only starts with the word "approve" is not an approval', () => {
  for (const text of ['approve? I am not sure about the second command', 'Approve nothing, the lint command is wrong', 'approve the profile only after the team agrees', 'approve - but not the lint command']) {
    assert.deepEqual(parseAnswer(text), { kind: 'unknown' }, text);
  }
  for (const text of ['approve', 'Approve  ', ' approve\nthe build is the same', 'approve \r\nthanks', 'approve.', 'APPROVE!', 'approve, thanks', 'approve: looks good']) {
    assert.deepEqual(parseAnswer(text), { kind: 'approve' }, text);
  }
});

test('TC-525 a text that only starts with the letter A is no approval', () => {
  const texts = ['A question first: what does fullCheck run?', 'a moment, I must ask the team before this runs', 'A new JDK is needed, do not run yet', 'A looks good', '**A** looks good', '- a new JDK is needed'];
  for (const text of texts) assert.deepEqual(parseAnswer(text), { kind: 'unknown' }, text);
});

test('TC-525 a note that refuses or asks to wait after the letter A is no approval', () => {
  for (const text of ['A - no, wait', 'A, but not the lint command', 'A: do not run yet', "A) don't run this", 'A.\nWait for the team', 'A\n- not yet']) {
    assert.deepEqual(parseAnswer(text), { kind: 'unknown' }, text);
  }
});

test('TC-525 the letter A with a separator, a line break or Markdown marks is an approval', () => {
  const texts = ['A', ' a ', 'A.', 'A)', 'A - the build is the same', 'A, thanks', 'A : ok', 'A\nnothing else changes', 'A \r\nthanks', '**A**', '*a*', '`A`', '__A__', '- A', '* **A**', '**A:** the build is the same', '**A**: fine', '- A: fine'];
  for (const text of texts) assert.deepEqual(parseAnswer(text), { kind: 'approve' }, text);
  assert.deepEqual(parseAnswer('**B**\nfullCheck: mvn -B verify'), { kind: 'change', commands: { fullCheck: 'mvn -B verify' } });
});
