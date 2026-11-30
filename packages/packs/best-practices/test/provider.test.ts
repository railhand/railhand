import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LibraryProvider } from '@railhand/best-practices-library';
import { testModuleContext } from '@railhand/core-testkit';
import { checkKnowledgeFile } from '@railhand/core-engine';
import { PACK_ROOT, TECHNOLOGIES, packFiles } from './helpers.ts';

const PACK_NAME = '@railhand/best-practices';

async function makeProvider(): Promise<LibraryProvider> {
  const ctx = await testModuleContext({ mode: 'service', moduleId: 'best-practices-library' });
  return new LibraryProvider({ ctx, config: { pack: PACK_NAME }, resolvePack: () => PACK_ROOT });
}

describe('TC-2103 the LibraryProvider reads the pack', () => {
  test('TC-2103 list() returns every file of the pack with its updated date', async () => {
    const provider = await makeProvider();
    const refs = await provider.list();
    const expected = packFiles().map((item) => `${item.folder}/${item.file}`).sort();
    assert.deepEqual(refs.map((ref) => `${ref.technology}/${ref.file}`).sort(), expected);
    for (const ref of refs) assert.match(ref.updated ?? '', /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual([...new Set(refs.map((ref) => ref.technology))].sort(), TECHNOLOGIES.map((item) => item.folder).sort());
  });

  test('TC-2103 read() returns a text that passes the library check for every file', async () => {
    const provider = await makeProvider();
    for (const ref of await provider.list()) {
      const text = await provider.read(ref);
      assert.ok(text, `${ref.technology}/${ref.file} can be read`);
      const kind = ref.file === 'index.md' ? 'library-index' : 'library';
      assert.deepEqual(checkKnowledgeFile(text, kind, 20), []);
    }
  });

  test('TC-2103 the provider is read only in service mode and check() succeeds', async () => {
    const provider = await makeProvider();
    assert.equal(provider.writable, false);
    assert.equal((await provider.checkSource()).ok, true);
  });
});
