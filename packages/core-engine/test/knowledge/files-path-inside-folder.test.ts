import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { KnowledgeStore } from '../../src/knowledge/files.ts';

test('KnowledgeStore.path keeps a file name inside the folder', () => {
  const store = new KnowledgeStore('/work/repos/app/knowledge');
  assert.equal(store.path('profile.md'), join('/work/repos/app/knowledge', 'profile.md'));
  assert.equal(store.path('best-practices/kotlin.md'), join('/work/repos/app/knowledge', 'best-practices', 'kotlin.md'));
  for (const name of ['../x.md', 'a/../../x.md', '/etc/x', 'a//b.md', 'a\\b.md', 'C:\\x.md', '', './x.md']) {
    assert.throws(() => store.path(name), /not a valid knowledge file name/, name);
  }
});
