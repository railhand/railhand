import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, knowledge, makeRig, profileText, REPO, rulesText, STORY } from './service-helpers.ts';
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
  rig.git.sync = () => {
    order.push('sync');
    return Promise.resolve('c1');
  };
  rig.units.analyzeQueue = [
    async () => {
      order.push('analyze-start');
      await gate;
      order.push('analyze-end');
      return { ok: true, result: knowledge() };
    },
  ];
  const first = rig.service.prepare(REPO, STORY);
  const second = rig.service.prepare(REPO, STORY);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(order, ['sync', 'analyze-start']);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(order.slice(0, 4), ['sync', 'analyze-start', 'analyze-end', 'sync']);
  assert.equal(rig.units.count('analyze'), 1);
});
