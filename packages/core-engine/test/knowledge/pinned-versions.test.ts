import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from '@railhand/core-testkit';
import type { TestContext } from 'node:test';
import { KnowledgeStore } from '../../src/knowledge/files.ts';
import { renderDocument } from '../../src/knowledge/frontmatter.ts';
import { readPinnedKnowledge } from '../../src/knowledge/pinned.ts';

const T1 = '2026-10-01T10:00:00Z';
const T2 = '2026-10-20T10:00:00Z';

function file(kind: string, updated: string, body: string): string {
  return renderDocument({ type: 'knowledge', kind, repository: 'demo', created: T1, updated, validated: updated, sourceCommit: 'c1', inputsHash: 'h' }, body);
}

/** profile.md at T1 refreshed to T2 (the old file is archived), and a new best practices file at T2. */
async function refreshed(t: TestContext): Promise<KnowledgeStore> {
  const store = new KnowledgeStore(await tempDir(t));
  await store.write('profile.md', file('profile', T1, 'RULES OF T1'));
  await store.write('standards.md', file('standards', T1, 'STANDARDS T1'));
  await store.write('glossary.md', file('glossary', T1, 'GLOSSARY T1'));
  await store.archive('profile.md', T1);
  await store.write('profile.md', file('profile', T2, 'RULES OF T2'));
  await store.write('best-practices/kotlin.md', file('best-practices', T2, 'KOTLIN T2'));
  await store.write('overrides.md', 'OVERRIDES NOW');
  return store;
}

test('TC-502 a story with profile.md at T1 reads T1 after a refresh made T2, and not the file that is new', async (t) => {
  const store = await refreshed(t);
  const recorded = { 'profile.md': T1, 'standards.md': T1, 'glossary.md': T1 };
  const pinned = await readPinnedKnowledge(store.dir, recorded, 'pinned');
  assert.match(pinned.repoKnowledge, /RULES OF T1/);
  assert.doesNotMatch(pinned.repoKnowledge, /RULES OF T2/);
  assert.doesNotMatch(pinned.repoKnowledge, /KOTLIN/);
  assert.match(pinned.repoKnowledge, /STANDARDS T1/);
  assert.match(pinned.repoKnowledge, /OVERRIDES NOW/);
  assert.match(pinned.glossary, /GLOSSARY T1/);
  assert.deepEqual(pinned.changed, []);
});

test('TC-502 a story without recorded versions reads the current files', async (t) => {
  const store = await refreshed(t);
  const current = await readPinnedKnowledge(store.dir, undefined, 'pinned');
  assert.match(current.repoKnowledge, /RULES OF T2/);
  assert.match(current.repoKnowledge, /KOTLIN T2/);
  assert.match((await readPinnedKnowledge(store.dir, {}, 'pinned')).repoKnowledge, /RULES OF T2/);
});

test('TC-502 a recorded version that is not in history falls back to the current file and is listed', async (t) => {
  const store = await refreshed(t);
  const pinned = await readPinnedKnowledge(store.dir, { 'profile.md': '2026-09-01T00:00:00Z' }, 'pinned');
  assert.match(pinned.repoKnowledge, /RULES OF T2/);
  assert.deepEqual(pinned.changed.map((entry) => entry.name), ['profile.md']);
});

test('TC-515 github-actions mode reads the current files and lists each file whose time differs from the record', async (t) => {
  const store = await refreshed(t);
  const recorded = { 'profile.md': T1, 'standards.md': T1, 'glossary.md': T1 };
  const current = await readPinnedKnowledge(store.dir, recorded, 'current');
  assert.match(current.repoKnowledge, /RULES OF T2/);
  assert.match(current.repoKnowledge, /KOTLIN T2/);
  assert.deepEqual(current.changed, [
    { name: 'profile.md', from: T1, to: T2 },
    { name: 'best-practices/kotlin.md', to: T2 },
  ]);
});
