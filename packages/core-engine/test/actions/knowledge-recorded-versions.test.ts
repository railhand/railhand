import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { review } from '../builders.ts';
import { readKnowledgeChanges } from '../../src/actions/knowledge-read.ts';
import { renderDocument } from '../../src/knowledge/frontmatter.ts';
import { KnowledgeStore } from '../../src/knowledge/files.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';

const KEY = 'TASK-0001';
const T1 = '2026-10-01T10:00:00Z';
const T2 = '2026-10-20T10:00:00Z';
const SPEC = { index: '# S', parts: [{ number: 1, title: 'P', slug: 'p', content: 'c' }] };

function file(kind: string, updated: string, body: string): string {
  return renderDocument({ type: 'knowledge', kind, repository: 'sample', created: T1, updated, validated: updated, sourceCommit: 'c1', inputsHash: 'h' }, body);
}

/** The story recorded T1 of profile.md. Then a refresh made T2 and archived T1. */
async function refreshedStory(t: TestContext, options: { mode?: 'github-actions' } = {}): Promise<Harness> {
  const h = await makeHarness(t, options.mode === undefined ? {} : { knowledgeMode: 'current' });
  await h.start(featureStart());
  h.knowledge.queuePrepare({ status: 'ready', versions: { 'profile.md': T1, 'standards.md': T1 } });
  const store = new KnowledgeStore(join(h.paths.repoDir('sample'), 'knowledge'));
  await store.write('profile.md', file('profile', T1, 'RULES OF T1'));
  await store.write('standards.md', file('standards', T1, 'STANDARDS T1'));
  await h.executor.execute([{ kind: 'update-record', storyKey: KEY, handle: [], patch: { knowledgeVersions: { 'profile.md': T1, 'standards.md': T1 } } }]);
  await store.archive('profile.md', T1);
  await store.write('profile.md', file('profile', T2, 'RULES OF T2'));
  await mkdir(join(store.dir, 'best-practices'), { recursive: true });
  await store.write('best-practices/kotlin.md', file('best-practices', T2, 'KOTLIN T2'));
  return h;
}

test('TC-502 the run of a unit reads the recorded version T1 after a refresh made T2', async (t) => {
  const h = await refreshedStory(t);
  h.units.queue('analyze-requirements', review());
  await h.tick(KEY);
  await h.tick(KEY);
  const input = h.units.inputs[0];
  assert.match(input?.variables.repoKnowledge ?? '', /RULES OF T1/);
  assert.doesNotMatch(input?.variables.repoKnowledge ?? '', /RULES OF T2|KOTLIN/);
});

test('TC-502 Gate 1 reads the recorded version T1 after a refresh made T2', async (t) => {
  const h = await refreshedStory(t);
  await h.executor.execute([{ kind: 'run-gates', storyKey: KEY, gate: 1, round: 1, spec: SPEC, sections: [], vagueWords: [] }]);
  assert.match(h.gates.requests[0]?.repoKnowledge ?? '', /RULES OF T1/);
  assert.doesNotMatch(h.gates.requests[0]?.repoKnowledge ?? '', /RULES OF T2/);
});

test('TC-515 github-actions mode reads the current files, logs knowledge-changed, saves the new time and lists it for the PR report', async (t) => {
  const h = await refreshedStory(t, { mode: 'github-actions' });
  await h.executor.execute([{ kind: 'run-gates', storyKey: KEY, gate: 1, round: 1, spec: SPEC, sections: [], vagueWords: [] }]);
  assert.match(h.gates.requests[0]?.repoKnowledge ?? '', /RULES OF T2/);
  const events = (await h.log(KEY)).filter((event) => event.kind === 'knowledge-changed');
  assert.deepEqual(events.map((event) => [event.file, event.from, event.to]), [['profile.md', T1, T2], ['best-practices/kotlin.md', undefined, T2]]);
  assert.equal((await h.record(KEY)).knowledgeVersions['profile.md'], T2);
  const lines = await readKnowledgeChanges(h.paths.storyDir(KEY));
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? '', /profile\.md changed from 2026-10-01T10:00:00Z to 2026-10-20T10:00:00Z/);
  await h.executor.execute([{ kind: 'run-gates', storyKey: KEY, gate: 1, round: 2, spec: SPEC, sections: [], vagueWords: [] }]);
  assert.equal((await h.log(KEY)).filter((event) => event.kind === 'knowledge-changed').length, 2);
  assert.equal((await readFile(join(h.paths.storyDir(KEY), 'knowledge-changes.md'), 'utf8')).split('\n').filter(Boolean).length, 2);
});
