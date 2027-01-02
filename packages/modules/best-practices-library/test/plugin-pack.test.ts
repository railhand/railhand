import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { tempDir, testModuleContext } from '@railhand/core-testkit';
import type { RunMode } from '@railhand/core-api';
import type { LibraryBlock } from '../src/config.ts';
import { LibraryProvider } from '../src/provider.ts';
import { libraryFile, makePack, writeTree } from './helpers.ts';

const COMPANY = '@yourcompany/best-practices';
const COMMON = { technology: 'kotlin', file: 'common.md' };

interface Setup {
  mode?: RunMode;
  config?: Partial<LibraryBlock>;
  /** The folder that the engine gives for a loaded plugin. `undefined` when no loaded plugin has the name. */
  pluginDir?: string | undefined;
  /** The folder that Node.js finds for an installed package. `undefined` when there is none. */
  installedDir?: string | undefined;
}

async function makeProvider(setup: Setup): Promise<LibraryProvider> {
  const base = await testModuleContext({ mode: setup.mode ?? 'service', moduleId: 'best-practices-library' });
  const ctx = { ...base, bestPracticesPackDir: (name: string) => (name === COMPANY ? setup.pluginDir : undefined) };
  const resolvePack = (name: string): string => {
    if (setup.installedDir === undefined) throw new Error(`cannot resolve ${name}`);
    return setup.installedDir;
  };
  return new LibraryProvider({ ctx, config: { pack: COMPANY, ...setup.config }, resolvePack });
}

/** A pack whose `kotlin/common.md` says where it comes from. */
async function markedPack(t: TestContext, mark: string): Promise<string> {
  const root = await tempDir(t);
  await writeTree(root, { 'kotlin/common.md': libraryFile('2026-10-02', mark) });
  return root;
}

test('TC-1414 list, read and check use the folder of a pack that was loaded as a plugin', async (t) => {
  const pluginDir = await makePack(t);
  const library = await makeProvider({ pluginDir });
  assert.deepEqual((await library.list()).filter((ref) => ref.technology === 'kotlin').map((ref) => ref.file), ['2.2.md', 'common.md', 'index.md']);
  assert.match((await library.read(COMMON)) ?? '', /BP-KOTLIN-001/);
  assert.deepEqual(await library.checkSource(), { ok: true, message: `Best practices are read from ${pluginDir}` });
});

test('TC-1415 a loaded plugin wins over an installed package with the same name', async (t) => {
  const library = await makeProvider({ pluginDir: await markedPack(t, 'plugin'), installedDir: await markedPack(t, 'installed') });
  assert.equal(await library.read(COMMON), libraryFile('2026-10-02', 'plugin'));
});

test('TC-1415 an installed package is used when no loaded plugin has the name, also with an engine that gives no function', async (t) => {
  const installedDir = await markedPack(t, 'installed');
  const withoutPlugin = await makeProvider({ installedDir });
  assert.equal(await withoutPlugin.read(COMMON), libraryFile('2026-10-02', 'installed'));
  const ctx = await testModuleContext({ mode: 'service', moduleId: 'best-practices-library' });
  const olderEngine = new LibraryProvider({ ctx, config: { pack: COMPANY }, resolvePack: () => installedDir });
  assert.equal(await olderEngine.read(COMMON), libraryFile('2026-10-02', 'installed'));
});

test('TC-1415 dir in local mode wins over a loaded plugin, and a name that nothing has fails the check', async (t) => {
  const pluginDir = await markedPack(t, 'plugin');
  const local = await makeProvider({ mode: 'local', pluginDir, config: { dir: await markedPack(t, 'folder') } });
  assert.equal(await local.read(COMMON), libraryFile('2026-10-02', 'folder'));
  const unknown = await makeProvider({});
  const result = await unknown.checkSource();
  assert.equal(result.ok, false);
  assert.match(result.message, /@yourcompany\/best-practices/);
});
