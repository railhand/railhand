import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, knowledge, libraryFile, makeRig, profileText, REPO, springLibrary, STORY } from './service-helpers.ts';

const dirOf = (root: string): string => knowledgeDirOf(root, REPO.name);
const bpFile = (root: string): string => join(dirOf(root), 'best-practices', 'spring-boot.md');

test('TC-516 one merged file with the common rules first and two library files', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  const text = await readFile(bpFile(rig.root), 'utf8');
  assert.match(text, /libraryFiles:\n {2}- spring-boot\/common.md@2026-10-02\n {2}- spring-boot\/4.1.md@2026-10-02/);
  assert.match(text, /technologyVersion: 4.1.3/);
  assert.match(text, /provider: library/);
  assert.equal(rig.notifications.length, 0);
});

test('TC-517 a newer version uses the newest older line and sends best-practices-missing with the exact command', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies: [{ name: 'spring-boot', version: '4.3.0' }] }) }) }];
  rig.provider.files.set('spring-boot/4.2.md', libraryFile('2026-10-04', '### BP-SPRING-4.2-001 Newer rule\nText.\n'));
  await rig.service.prepare(REPO, STORY);
  const text = await readFile(bpFile(rig.root), 'utf8');
  assert.match(text, /spring-boot\/4.2.md@2026-10-04/);
  assert.equal(text.includes('4.1.md'), false);
  assert.equal(rig.notifications.length, 1);
  const note = rig.notifications[0];
  assert.equal(note?.kind, 'best-practices-missing');
  assert.equal(note.action, 'railhand best-practices update spring-boot --version 4.3');
  assert.deepEqual(note.recipients, [STORY.owner]);
  await rig.service.prepare(REPO, STORY);
  assert.equal(rig.notifications.length, 1);
});

test('TC-517 an older version uses only common.md', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies: [{ name: 'spring-boot', version: '3.9.1' }] }) }) }];
  await rig.service.prepare(REPO, STORY);
  const text = await readFile(bpFile(rig.root), 'utf8');
  assert.match(text, /libraryFiles:\n {2}- spring-boot\/common.md@2026-10-02\n/);
  assert.equal(rig.notifications[0]?.action, 'railhand best-practices update spring-boot --version 3.9');
});

test('TC-518 a newer library file merges again and a file older than 90 days gives a warning', async (t) => {
  const rig = await makeRig(t, {}, springLibrary('2026-06-01'));
  const first = await rig.service.prepare(REPO, STORY);
  assert.ok(first.status === 'needs-approval');
  const warned = rig.logLines.filter((line) => line.includes('is older than 90d'));
  assert.equal(warned.length, 2);
  rig.provider.files.set('spring-boot/common.md', libraryFile('2026-10-20', '### BP-SPRING-001 Use constructor injection\nNew text.\n'));
  await rig.service.prepare(REPO, STORY);
  const text = await readFile(bpFile(rig.root), 'utf8');
  assert.match(text, /spring-boot\/common.md@2026-10-20/);
  assert.match(text, /New text/);
  const history = await readdir(join(dirOf(rig.root), 'history'));
  assert.ok(history.some((name) => name.startsWith('best-practices-spring-boot-')));
});

test('TC-518 a library that did not change does not write the file again', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  const before = (await stat(bpFile(rig.root))).mtimeMs;
  rig.clock.advance(60_000);
  await rig.service.prepare(REPO, STORY);
  assert.equal((await stat(bpFile(rig.root))).mtimeMs, before);
});

test('TC-519 a technology that leaves the profile moves its file to history', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await stat(bpFile(rig.root));
  rig.clock.advance(8 * 86_400_000);
  const profile = profileText({}, { technologies: [{ name: 'kotlin', version: '2.2.20' }] });
  rig.units.refreshQueue = [(call) => ({ ok: true, result: call.variables.currentFile?.includes('# Profile') === true ? { changed: true, content: profile, changeLogLine: 'no spring' } : { changed: false } })];
  await rig.service.prepare(REPO, STORY);
  await assert.rejects(stat(bpFile(rig.root)));
  const history = await readdir(join(dirOf(rig.root), 'history'));
  assert.ok(history.some((name) => name.startsWith('best-practices-spring-boot-')));
});

test('TC-516 only the first maxTechnologies technologies are merged', async (t) => {
  const config = CoreConfigSchema.parse({ bestPractices: { maxTechnologies: 1 } });
  const rig = await makeRig(t, { config });
  const technologies = [{ name: 'kotlin', version: '2.2.20' }, { name: 'spring-boot', version: '4.1.3' }];
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies }) }) }];
  await rig.service.prepare(REPO, STORY);
  await assert.rejects(stat(bpFile(rig.root)));
});

test('TC-509 a merge that fails the checks keeps the old file and warns', async (t) => {
  const rig = await makeRig(t);
  rig.provider.files.set('spring-boot/common.md', libraryFile('2026-10-02', 'no rule blocks here https://x.example\n'));
  rig.provider.files.set('spring-boot/4.1.md', libraryFile('2026-10-03', 'none\n'));
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'needs-approval');
  await assert.rejects(stat(bpFile(rig.root)));
  assert.ok(rig.logLines.some((line) => line.includes('best-practices/spring-boot.md was not saved')));
});

for (const version of ['4.2.0', '4.x']) {
  test(`TC-517 a listed line without a file uses the newest older line and notifies (version ${version})`, async (t) => {
    // The index of springLibrary lists the line 4.2, and there is no 4.2.md.
    const rig = await makeRig(t);
    rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies: [{ name: 'spring-boot', version }] }) }) }];
    await rig.service.prepare(REPO, STORY);
    assert.match(await readFile(bpFile(rig.root), 'utf8'), /libraryFiles:\n {2}- spring-boot\/common.md@2026-10-02\n {2}- spring-boot\/4.1.md@2026-10-02\n/);
    assert.equal(rig.notifications[0]?.action, 'railhand best-practices update spring-boot --version 4.2');
  });
}

test('TC-518 a changed rule text with the same updated date merges again', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  // An override of a team changes what `read` gives, and the date in the list of files stays.
  rig.provider.files.set('spring-boot/common.md', libraryFile('2026-10-02', '### BP-SPRING-001 Company rule\nThe text of the company.\n'));
  rig.clock.advance(60_000);
  await rig.service.prepare(REPO, STORY);
  assert.match(await readFile(bpFile(rig.root), 'utf8'), /The text of the company\./);
  const history = await readdir(join(dirOf(rig.root), 'history'));
  assert.ok(history.some((name) => name.startsWith('best-practices-spring-boot-')));
});

test('TC-544 every knowledge step warns about a missing best-practices file, so each pull request report has the warning', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies: [{ name: 'spring-boot', version: '4.3.0' }] }) }) }];
  const warning = 'The best-practices file for spring-boot 4.3 is missing. Run: railhand best-practices update spring-boot --version 4.3';
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  const later = await rig.service.prepare(REPO, STORY);
  assert.ok(later.status === 'ready');
  assert.deepEqual(later.warnings.filter((line) => line === warning), [warning]);
  assert.equal(rig.notifications.length, 1, 'the notification is sent once, when the merged file is written');
});
