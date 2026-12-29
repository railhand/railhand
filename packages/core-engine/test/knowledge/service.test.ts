import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, knowledge, makeRig, REPO, rulesText, STORY } from './service-helpers.ts';

const dirOf = (root: string): string => knowledgeDirOf(root, REPO.name);

test('TC-501 no knowledge: four files are written and best practices are merged', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [() => ({ ok: true, result: knowledge() })];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'needs-approval');
  for (const name of ['profile.md', 'standards.md', 'limitations.md', 'glossary.md', 'inventory.json', 'best-practices/spring-boot.md']) {
    await stat(join(dirOf(rig.root), name));
  }
  const merged = await readFile(join(dirOf(rig.root), 'best-practices', 'spring-boot.md'), 'utf8');
  assert.ok(merged.indexOf('BP-SPRING-001') < merged.indexOf('BP-SPRING-4.1-001'));
  await assert.rejects(stat(join(dirOf(rig.root), 'overrides.md')));
  assert.equal(rig.commands.length, 0);
});

test('TC-501 after the approval the story is ready and the versions list each file', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  const ready = await approveAndPrepare(rig);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(Object.keys(ready.versions).sort(), ['best-practices/spring-boot.md', 'glossary.md', 'limitations.md', 'profile.md', 'standards.md']);
  assert.equal(ready.versions['profile.md'], '2026-10-28T10:00:00Z');
  assert.deepEqual(rig.commands.map((argv) => argv[0]), ['java', 'mvn']);
  assert.equal(rig.units.count('analyze'), 1);
  assert.match(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8'), /verified: true/);
});

test('TC-505 the differences go to the section Differences of profile.md', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ differences: ['README says Java 17, pom says 21'] }) }];
  await rig.service.prepare(REPO, STORY);
  const profile = await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8');
  assert.match(profile, /## Differences\n\n- README says Java 17, pom says 21\n/);
  assert.ok(profile.indexOf('## Differences') < profile.indexOf('## Change log'));
});

test('TC-505 the orchestrator sets the owned front matter and not the agent', async (t) => {
  const rig = await makeRig(t);
  rig.git.commit = 'c0ffee';
  const standards = rulesText('standards', 'STD-001').replace('kind: standards', 'kind: standards\nupdated: old\nsourceCommit: fake');
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ standards }) }];
  await rig.service.prepare(REPO, STORY);
  const text = await readFile(join(dirOf(rig.root), 'standards.md'), 'utf8');
  assert.match(text, /updated: 2026-10-28T10:00:00Z/);
  assert.match(text, /sourceCommit: c0ffee/);
  assert.match(text, /repository: demo-service/);
  assert.equal(text.includes('fake'), false);
});

test('TC-506 a tool with the wrong version blocks the story with the tool name', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.java = { exitCode: 0, output: 'openjdk version "17.0.1"', timedOut: false };
  await rig.service.prepare(REPO, STORY);
  const result = await approveAndPrepare(rig);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /java/);
  assert.equal(rig.commands.some((argv) => argv[0] === 'mvn'), false);
});

test('TC-506 a tool that is not installed blocks the story', async (t) => {
  const rig = await makeRig(t, { runCommand: () => Promise.reject(new Error('Cannot start java')) });
  await rig.service.prepare(REPO, STORY);
  const result = await approveAndPrepare(rig);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /java/);
});

test('TC-509 a refresh that fails the checks keeps the old file, logs a warning and the story continues', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  const before = await readFile(join(dirOf(rig.root), 'standards.md'), 'utf8');
  rig.clock.advance(8 * 86_400_000);
  const bad = '---\nkind: standards\n---\nno rules, https://x.example';
  rig.units.refreshQueue = [{ ok: true, result: { changed: true, content: bad, changeLogLine: 'x' } }];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'ready');
  assert.equal(await readFile(join(dirOf(rig.root), 'standards.md'), 'utf8'), before);
  assert.ok(rig.logLines.some((line) => line.includes('standards.md was not refreshed')));
});

test('TC-509 a missing profile blocks when the analysis fails', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: false, message: 'analyze-repository failed (crashed): timeout' }];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /profile\.md/);
  assert.equal(rig.logLines.filter((line) => line.includes('analyze-repository failed (crashed): timeout')).length, 1);
});

test('TC-509 a failed analysis logs once when several non-profile files are missing, while distinct save failures each warn', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  const store = rig.service.store(REPO.name);
  await store.archive('standards.md', '2026-10-02T00:00:00Z');
  await store.archive('limitations.md', '2026-10-02T00:00:00Z');
  await store.archive('glossary.md', '2026-10-02T00:00:00Z');
  rig.logLines.length = 0;

  rig.units.analyzeQueue = [{ ok: false, message: 'analyze-repository failed (crashed): 503' }];
  const afterFail = await rig.service.prepare(REPO, STORY);
  assert.equal(afterFail.status, 'ready');
  assert.equal(afterFail.warnings.filter((w) => w.includes('analyze-repository failed (crashed): 503')).length, 1);
  assert.equal(rig.logLines.filter((line) => line.includes('analyze-repository failed (crashed): 503')).length, 1);

  rig.logLines.length = 0;
  const badStandards = '---\nkind: standards\n---\nno rules, https://x.example';
  const badLimitations = '---\nkind: limitations\n---\nno rules, https://x.example';
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ standards: badStandards, limitations: badLimitations }) }];
  const afterBad = await rig.service.prepare(REPO, STORY);
  assert.equal(afterBad.status, 'ready');
  assert.equal(afterBad.warnings.filter((w) => w.startsWith('standards.md was not saved:')).length, 1);
  assert.equal(afterBad.warnings.filter((w) => w.startsWith('limitations.md was not saved:')).length, 1);
});

test('TC-513 changed false sets only validated, sourceCommit and inputsHash', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  const before = await readFile(join(dirOf(rig.root), 'limitations.md'), 'utf8');
  rig.clock.advance(8 * 86_400_000);
  rig.git.commit = 'c2';
  await rig.service.prepare(REPO, STORY);
  const after = await readFile(join(dirOf(rig.root), 'limitations.md'), 'utf8');
  assert.match(after, /validated: 2026-11-05T10:00:00Z/);
  assert.match(after, /sourceCommit: c2/);
  assert.match(after, /updated: 2026-10-28T10:00:00Z/);
  assert.equal(after.slice(after.indexOf('# limitations')), before.slice(before.indexOf('# limitations')));
  assert.equal(rig.units.count('refresh'), 4);
});

test('TC-357 the knowledge source clone lives in the managed clone root', async (t) => {
  const cloneRoot = await tempDir(t);
  const rig = await makeRig(t, { cloneRoot });
  await rig.service.prepare(REPO, STORY);
  assert.deepEqual(rig.git.syncDirs, [join(cloneRoot, '.knowledge', REPO.name)]);
});

test('TC-866 the source clone has the name of the host, the owner and the repository, so two repositories never share it', async (t) => {
  const cloneRoot = await tempDir(t);
  const rig = await makeRig(t, { cloneRoot });
  await rig.service.prepare({ ...REPO, sourceKey: 'github--team-a--demo-service' }, STORY);
  assert.deepEqual(rig.git.syncDirs, [join(cloneRoot, '.knowledge', 'github--team-a--demo-service')]);
});
