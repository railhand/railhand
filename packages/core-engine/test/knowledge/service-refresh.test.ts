import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { KnowledgeStore } from '../../src/knowledge/files.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { atomicWrite } from '../../src/platform/files.ts';
import { approveAndPrepare, knowledge, libraryFile, makeRig, profileText, REPO, rulesText, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';
import type { RefreshCall } from '../../src/knowledge/types.ts';

const dirOf = (root: string): string => knowledgeDirOf(root, REPO.name);

async function readyRig(t: Parameters<typeof makeRig>[0]): Promise<Rig> {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  return rig;
}

/** A refresh answer that changes `standards.md` only. */
function standardsChange(text: string): Rig['units']['refreshQueue'] {
  const content = rulesText('standards', 'STD-001').replace('The rule text.', text);
  return [(call) => ({ ok: true, result: call.variables.currentFile?.includes('# standards') === true ? { changed: true, content, changeLogLine: 'Rule text changed' } : { changed: false } })];
}

test('TC-537 refresh-knowledge receives the configured knowledge file size limit', async (t) => {
  const config = CoreConfigSchema.parse({ knowledge: { maxFileKb: 32 } });
  const rig = await makeRig(t, { config });
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  rig.clock.advance(8 * 86_400_000);
  const limits: string[] = [];
  rig.units.refreshQueue = [
    (call) => {
      limits.push(call.variables.maxFileKb ?? '');
      return { ok: true, result: { changed: false } };
    },
  ];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'ready');
  assert.ok(limits.length > 0);
  assert.ok(limits.every((limit) => limit === '31'));
});

/** The problems that the check of each refresh call finds in each of the given contents. The refresh itself changes nothing. */
async function refreshProblems(t: Parameters<typeof makeRig>[0], file: string, contents: string[]): Promise<(readonly string[])[]> {
  const rig = await readyRig(t);
  rig.clock.advance(8 * 86_400_000);
  const problems: (readonly string[])[] = [];
  rig.units.refreshQueue = [
    (call) => {
      if (call.variables.currentFile?.includes(file) === true) {
        const check = (call as RefreshCall).checkResult;
        assert.ok(check, 'the call has a result check');
        for (const content of contents) problems.push(check({ changed: true, content, changeLogLine: 'Rule text changed' }));
        problems.push(check({ changed: false }));
      }
      return { ok: true, result: { changed: false } };
    },
  ];
  await rig.service.prepare(REPO, STORY);
  return problems;
}

/** A valid `standards.md` of exactly `bytes` bytes, as an agent gives it. */
function standardsOfSize(bytes: number): string {
  const base = rulesText('standards', 'STD-001');
  return base.replace('The rule text.', `The rule text.${'x'.repeat(bytes - Buffer.byteLength(base))}`);
}

test('TC-537 content at the limit that the prompt gets still fits after the orchestrator adds its text', async (t) => {
  // The default limit is 40 KB, the prompt gets 39 KB.
  const problems = await refreshProblems(t, '# standards', [standardsOfSize(39 * 1024), standardsOfSize(40 * 1024)]);
  assert.deepEqual(problems[0], []);
  assert.match(problems[1]?.join() ?? '', /^The file has \d+ bytes, the limit is 40960 bytes$/);
  assert.deepEqual(problems[2], []);
});

test('TC-527 the refresh gives the runner the checks of a save, without the version check', async (t) => {
  const noLog = rulesText('standards', 'STD-001').replace(/\n## Change log[\s\S]*$/, '\n');
  assert.deepEqual((await refreshProblems(t, '# standards', [noLog]))[0], ['The file has no section "## Change log"']);
  // A version that is a phrase does not lose the refresh, because the best-practices merge handles it (AC-509.6).
  const phrase = profileText({}, { technologies: [{ name: 'spring-boot', version: 'the newest one' }] });
  assert.deepEqual((await refreshProblems(t, '# Profile', [phrase]))[0], []);
});

test('TC-514 changed true moves the old file to history, sets updated and adds the change log line', async (t) => {
  const rig = await readyRig(t);
  rig.clock.advance(8 * 86_400_000);
  rig.units.refreshQueue = standardsChange('The new rule text.');
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'ready');
  const text = await readFile(join(dirOf(rig.root), 'standards.md'), 'utf8');
  assert.match(text, /The new rule text/);
  assert.match(text, /updated: 2026-11-05T10:00:00Z/);
  assert.match(text, /- 2026-11-05: Rule text changed/);
  const history = await readdir(join(dirOf(rig.root), 'history'));
  assert.ok(history.includes('standards-2026-10-28T10-00-00Z.md'));
  assert.match(await readFile(join(dirOf(rig.root), 'history', 'standards-2026-10-28T10-00-00Z.md'), 'utf8'), /The rule text\./);
});

test('TC-808 two parallel prepares of one repository run one after the other', async (t) => {
  const rig = await makeRig(t);
  const order: string[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = Promise.withResolvers<undefined>();
  rig.git.sync = () => {
    order.push('sync');
    return Promise.resolve('c1');
  };
  rig.units.analyzeQueue = [
    async () => {
      order.push('analyze-start');
      started.resolve(undefined);
      await gate;
      order.push('analyze-end');
      return { ok: true, result: knowledge() };
    },
  ];
  const first = rig.service.prepare(REPO, STORY);
  const second = rig.service.prepare(REPO, STORY);
  await started.promise;
  assert.deepEqual(order, ['sync', 'analyze-start']);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order.slice(0, 4), ['sync', 'analyze-start', 'analyze-end', 'sync']);
  assert.equal(rig.units.count('analyze'), 1);
});

/** A `profile.md` that the engine cannot read: broken YAML, and values of a wrong type. */
const UNREADABLE_PROFILES: [string, string][] = [
  ['invalid YAML in the front matter', profileText().replace('autonomy: full', 'note: Build: Maven')],
  ['a boolean in env', profileText({}, { env: { CI: true } })],
  ['a command with no value', profileText({ lint: null })],
];

for (const [name, content] of UNREADABLE_PROFILES) {
  test(`a refreshed profile with ${name} is not saved and the old commands stay`, async (t) => {
    const rig = await readyRig(t);
    const file = join(dirOf(rig.root), 'profile.md');
    const before = await readFile(file, 'utf8');
    rig.clock.advance(8 * 86_400_000);
    rig.units.refreshQueue = [(call) => ({ ok: true, result: call.variables.currentFile?.includes('# Profile') === true ? { changed: true, content, changeLogLine: 'changed' } : { changed: false } })];
    const result = await rig.service.prepare(REPO, STORY);
    assert.equal(result.status, 'ready');
    assert.match(result.warnings.join('\n'), /profile\.md was not refreshed.*profile\.md has no valid front matter|profile\.md was not refreshed.*front matter is not valid/);
    const after = await readFile(file, 'utf8');
    assert.match(after, /fullCheck: mvn clean verify/);
    assert.equal(after.replace(/^(validated|sourceCommit|inputsHash):.*$/gm, ''), before.replace(/^(validated|sourceCommit|inputsHash):.*$/gm, ''));
  });
}

test('the refresh of an unreadable profile gets the reason for its repair run', async (t) => {
  const problems = await refreshProblems(t, '# Profile', UNREADABLE_PROFILES.map(([, content]) => content));
  assert.match(problems[0]?.join() ?? '', /profile\.md has no valid front matter/);
  assert.match(problems[1]?.join() ?? '', /env\.CI/);
  assert.match(problems[2]?.join() ?? '', /commands\.lint/);
});

/** Makes the write of one knowledge file fail, like a kill between the history step and the write of a save. */
function failWriteOf(t: Parameters<typeof makeRig>[0], file: string): void {
  t.mock.method(KnowledgeStore.prototype, 'write', async function (this: KnowledgeStore, name: string, text: string) {
    if (name === file) throw new Error('killed before the write');
    await atomicWrite(this.path(name), text);
  });
}

test('a save that stops after the history step keeps the current file', async (t) => {
  const rig = await readyRig(t);
  rig.clock.advance(8 * 86_400_000);
  rig.units.refreshQueue = standardsChange('The new rule text.');
  failWriteOf(t, 'standards.md');
  await assert.rejects(rig.service.prepare(REPO, STORY), /killed before the write/);
  assert.match(await readFile(join(dirOf(rig.root), 'standards.md'), 'utf8'), /The rule text\./);
  assert.ok((await readdir(join(dirOf(rig.root), 'history'))).includes('standards-2026-10-28T10-00-00Z.md'));
});

test('a best-practices save that stops after the history step keeps the current file', async (t) => {
  const rig = await readyRig(t);
  const file = join(dirOf(rig.root), 'best-practices', 'spring-boot.md');
  const before = await readFile(file, 'utf8');
  rig.provider.files.set('spring-boot/common.md', libraryFile('2026-10-05', '### BP-SPRING-001 A newer rule\nText.\n'));
  failWriteOf(t, 'best-practices/spring-boot.md');
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'ready');
  assert.match(result.warnings.join('\n'), /killed before the write/);
  assert.equal(await readFile(file, 'utf8'), before);
});
