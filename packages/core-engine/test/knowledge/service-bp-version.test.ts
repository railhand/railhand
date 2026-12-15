import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { parseDocument } from '../../src/knowledge/frontmatter.ts';
import { approveAndPrepare, knowledge, libraryFile, makeRig, profileText, REPO, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';
import type { TestContext } from 'node:test';

const PHRASE = 'Spring Boot 4.1 or newer (README.md; pom.xml declares no version)';

async function rigWith(t: TestContext, version: string): Promise<Rig> {
  const rig = await makeRig(t);
  rig.provider.files.set('spring-boot/4.2.md', libraryFile('2026-10-04', '### BP-SPRING-4.2-001 Newer rule\nText.\n'));
  const profile = profileText({}, { technologies: [{ name: 'spring-boot', version }] });
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile }) }];
  return rig;
}

async function mergedFile(rig: Rig): Promise<string> {
  return readFile(join(knowledgeDirOf(rig.root, REPO.name), 'best-practices', 'spring-boot.md'), 'utf8');
}

test('TC-531 a phrase with a number uses the line of the number and sends no notification', async (t) => {
  const rig = await rigWith(t, PHRASE);
  const result = await rig.service.prepare(REPO, STORY);
  const text = await mergedFile(rig);
  assert.match(text, /spring-boot\/4.1.md@2026-10-02/);
  assert.equal(text.includes('4.2.md'), false);
  assert.equal(parseDocument(text)?.data.technologyVersion, '4.1');
  assert.equal(rig.notifications.length, 0);
  assert.equal(result.status, 'needs-approval');
});

test('TC-531 a phrase with a number that has no library file sends the command with the number and never the phrase', async (t) => {
  const rig = await rigWith(t, 'Spring Boot 4.3 or newer (README.md)');
  await rig.service.prepare(REPO, STORY);
  assert.equal(rig.notifications.length, 1);
  const [note] = rig.notifications;
  assert.equal(note?.action, 'railhand best-practices update spring-boot --version 4.3');
  assert.equal(note.where, 'spring-boot/4.3.md');
});

test('TC-531 a phrase without a number uses common.md and the newest line, sends no notification and warns', async (t) => {
  const rig = await rigWith(t, 'the version is in the README only');
  await rig.service.prepare(REPO, STORY);
  const text = await mergedFile(rig);
  assert.match(text, /libraryFiles:\n {2}- spring-boot\/common.md@2026-10-02\n {2}- spring-boot\/4.2.md@2026-10-04/);
  assert.equal(parseDocument(text)?.data.technologyVersion, '4.2');
  assert.equal(rig.notifications.length, 0);
  const warned = rig.logLines.filter((line) => line.includes('The version of the technology spring-boot is unknown'));
  assert.equal(warned.length, 1);
  assert.match(warned[0] ?? '', /newest line 4\.2/);
});

test('TC-531 an empty text uses common.md and the newest line quietly with no notification and no warning', async (t) => {
  const rig = await rigWith(t, '');
  await rig.service.prepare(REPO, STORY);
  const text = await mergedFile(rig);
  assert.match(text, /libraryFiles:\n {2}- spring-boot\/common.md@2026-10-02\n {2}- spring-boot\/4.2.md@2026-10-04/);
  assert.equal(parseDocument(text)?.data.technologyVersion, '4.2');
  assert.equal(rig.notifications.length, 0);
  assert.equal(rig.logLines.filter((line) => line.includes('The version of the technology spring-boot is unknown')).length, 0);
  const ready = await approveAndPrepare(rig);
  assert.ok(ready.status === 'ready');
  assert.equal(ready.warnings.filter((line) => line.includes('The version of the technology spring-boot is unknown')).length, 0);
});

test('TC-531 the warning for a phrase without a number is in the warnings of the result and the second run does not write the file again', async (t) => {
  const rig = await rigWith(t, 'unknown');
  await rig.service.prepare(REPO, STORY);
  const before = await mergedFile(rig);
  rig.clock.advance(60_000);
  const ready = await approveAndPrepare(rig);
  assert.ok(ready.status === 'ready');
  assert.equal(ready.warnings.filter((line) => line.includes('The version of the technology spring-boot is unknown')).length, 1);
  assert.equal(await mergedFile(rig), before);
  assert.equal(rig.notifications.length, 0);
});

test('TC-531 an unparsed version with a library that has no line uses only common.md and warns, and an empty text does so quietly', async (t) => {
  const rig = await rigWith(t, 'latest');
  rig.provider.files.set('spring-boot/index.md', '---\ntechnology: spring-boot\nversionModel: minor\nlines: []\nupdated: 2026-10-01\n---\n## Change log\n\n- first\n');
  await rig.service.prepare(REPO, STORY);
  const text = await mergedFile(rig);
  assert.match(text, /libraryFiles:\n {2}- spring-boot\/common.md@2026-10-02\n/);
  assert.equal(text.includes('4.1.md'), false);
  assert.equal(parseDocument(text)?.data.technologyVersion, 'unknown');
  assert.equal(rig.notifications.length, 0);
  assert.ok(rig.logLines.some((line) => line.includes('only the common rules were used')));

  const quiet = await rigWith(t, '');
  quiet.provider.files.set('spring-boot/index.md', '---\ntechnology: spring-boot\nversionModel: minor\nlines: []\nupdated: 2026-10-01\n---\n## Change log\n\n- first\n');
  await quiet.service.prepare(REPO, STORY);
  assert.equal(parseDocument(await mergedFile(quiet))?.data.technologyVersion, 'unknown');
  assert.equal(quiet.logLines.some((line) => line.includes('only the common rules were used')), false);
});
