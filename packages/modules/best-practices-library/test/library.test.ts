import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { describeBestPracticesProviderContract, describeModuleProviderContract, expectOrchError, tempDir, testModuleContext } from '@railhand/core-testkit';
import type { RunMode } from '@railhand/core-api';
import { LibraryProvider, defaultResolvePack } from '../src/provider.ts';
import provider from '../src/index.ts';
import { COMMON_BODY, libraryFile, makePack, writeTree } from './helpers.ts';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACK_NAME = '@railhand/best-practices';

interface Setup {
  mode?: RunMode;
  dir?: string;
  overrideDir?: string;
  packRoot?: string;
}

async function makeProvider(setup: Setup): Promise<LibraryProvider> {
  const ctx = await testModuleContext({ mode: setup.mode ?? 'local', moduleId: 'best-practices-library' });
  const config = {
    pack: PACK_NAME,
    ...(setup.dir === undefined ? {} : { dir: setup.dir }),
    ...(setup.overrideDir === undefined ? {} : { overrideDir: setup.overrideDir }),
  };
  const resolvePack = (name: string): string => {
    if (setup.packRoot === undefined || name !== PACK_NAME) throw new Error(`cannot resolve ${name}`);
    return setup.packRoot;
  };
  return new LibraryProvider({ ctx, config, resolvePack });
}

test('TC-1401 list gives one entry per technology file with the updated date', async (t) => {
  const library = await makeProvider({ mode: 'github-actions', packRoot: await makePack(t) });
  const list = await library.list();
  assert.deepEqual(list.filter((ref) => ref.technology === 'kotlin'), [
    { technology: 'kotlin', file: '2.2.md', updated: '2026-10-03' },
    { technology: 'kotlin', file: 'common.md', updated: '2026-10-02' },
    { technology: 'kotlin', file: 'index.md', updated: '2026-10-01' },
  ]);
  assert.deepEqual(list.filter((ref) => ref.technology === 'java').map((ref) => ref.file), ['broken.md', 'index.md']);
  assert.ok(list.filter((ref) => ref.technology === 'java').every((ref) => ref.updated === undefined));
  assert.ok(!list.some((ref) => ref.technology === 'history' || ref.technology === 'docs' || ref.file === 'notes.txt' || ref.file === 'README.md'));
});

test('TC-1401 read gives the file text and undefined for a missing file', async (t) => {
  const library = await makeProvider({ mode: 'service', packRoot: await makePack(t) });
  assert.equal(await library.read({ technology: 'kotlin', file: 'common.md' }), libraryFile('2026-10-02', COMMON_BODY));
  assert.equal(await library.read({ technology: 'kotlin', file: 'none.md' }), undefined);
});

test('TC-1401 the real pack package is found by import.meta.resolve and a wrong name is not', async () => {
  assert.ok((await readdir(defaultResolvePack(PACK_NAME))).includes('package.json'));
  assert.throws(() => defaultResolvePack('@railhand/no-such-pack'));
});

test('TC-1402 with dir set in local mode the folder is read and written, atomically and without temp files left', async (t) => {
  const dir = await tempDir(t);
  const library = await makeProvider({ dir, packRoot: await makePack(t) });
  const ref = { technology: 'python', file: 'common.md' };
  await library.write(ref, libraryFile('2026-10-05', ''));
  await library.write(ref, libraryFile('2026-10-06', ''));
  assert.equal(await readFile(join(dir, 'python', 'common.md'), 'utf8'), libraryFile('2026-10-06', ''));
  assert.deepEqual(await readdir(join(dir, 'python')), ['common.md']);
  assert.deepEqual(await library.list(), [{ ...ref, updated: '2026-10-06' }]);
});

test('TC-1402 in service mode the pack is used even when dir is set and write throws permanent', async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, { 'kotlin/common.md': 'folder content' });
  const library = await makeProvider({ mode: 'service', dir, packRoot: await makePack(t) });
  assert.equal(await library.read({ technology: 'kotlin', file: 'common.md' }), libraryFile('2026-10-02', COMMON_BODY));
  const error = await expectOrchError(() => library.write({ technology: 'kotlin', file: 'common.md' }, 'x'));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /best-practices source is read only/);
});

test('TC-1402 a reference that leaves the folder is refused', async (t) => {
  const library = await makeProvider({ dir: await tempDir(t) });
  const refs = [
    { technology: '..', file: 'x.md' },
    { technology: 'a', file: '../x.md' },
    { technology: 'a/b', file: 'x.md' },
    { technology: 'a', file: 'x.txt' },
  ];
  for (const ref of refs) {
    const error = await expectOrchError(() => library.write(ref, 'x'));
    assert.equal(error.kind, 'permanent');
    await expectOrchError(() => library.read(ref));
  }
});

test('TC-1402 list leaves out the names that read and write refuse', async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, { 'kotlin/common.md': libraryFile('2026-10-02', ''), 'kotlin/a..b.md': 'x', 'x..y/common.md': 'x', 'kotlin/.hidden.md': 'x' });
  const library = await makeProvider({ dir });
  assert.deepEqual((await library.list()).map((ref) => `${ref.technology}/${ref.file}`), ['kotlin/common.md']);
});

test('TC-1403 read returns the override rule and keeps the other rules', async (t) => {
  const packRoot = await makePack(t);
  const overrideDir = await tempDir(t);
  await writeTree(overrideDir, { 'kotlin/common.md': '### BP-KOTLIN-003 Prefer data classes\nOVERRIDE text.\n' });
  const library = await makeProvider({ mode: 'github-actions', packRoot, overrideDir });
  const text = await library.read({ technology: 'kotlin', file: 'common.md' });
  assert.ok(text);
  assert.ok(text.includes('OVERRIDE text.'));
  assert.ok(!text.includes('Use `data class` for plain values.'));
  assert.ok(text.includes('Declare variables with `val`.'));
  assert.ok(text.includes('Do not use the not-null operator.'));
  assert.equal(await library.read({ technology: 'kotlin', file: '2.2.md' }), libraryFile('2026-10-03', '### BP-KOTLIN-2.2-001 Use context parameters\nText.\n'));
});

test('TC-1403 a missing override folder changes nothing', async (t) => {
  const packRoot = await makePack(t);
  const library = await makeProvider({ mode: 'service', packRoot, overrideDir: join(await tempDir(t), 'missing') });
  assert.equal(await library.read({ technology: 'kotlin', file: 'common.md' }), libraryFile('2026-10-02', COMMON_BODY));
});

test('TC-1404 check fails with the path when dir does not exist', async (t) => {
  const missing = join(await tempDir(t), 'missing-dir');
  const library = await makeProvider({ dir: missing, packRoot: await makePack(t) });
  const result = await library.checkSource();
  assert.equal(result.ok, false);
  assert.ok(result.message.includes(missing));
  await expectOrchError(() => library.list());
});

test('TC-1404 check fails when the pack cannot be resolved and passes when it can', async (t) => {
  const broken = await makeProvider({ mode: 'service' });
  const result = await broken.checkSource();
  assert.equal(result.ok, false);
  assert.ok(result.message.includes(PACK_NAME));
  const error = await expectOrchError(() => broken.list());
  assert.equal(error.kind, 'permanent');
  const good = await makeProvider({ mode: 'service', packRoot: await makePack(t) });
  assert.equal((await good.checkSource()).ok, true);
});

test('TC-1404 the module check reads the adapter, and a dir that is a file fails', async (t) => {
  const ctx = await testModuleContext({ moduleId: 'best-practices-library' });
  const dir = await tempDir(t);
  const instance = await provider.create({ bestPracticesLibrary: { pack: PACK_NAME, dir } }, ctx);
  assert.equal((await provider.check(instance)).ok, true);
  assert.deepEqual(provider.configSchema.parse({}), { bestPracticesLibrary: { pack: PACK_NAME } });
  await writeTree(dir, { 'a-file.md': 'x' });
  const other = await provider.create({ bestPracticesLibrary: { pack: PACK_NAME, dir: join(dir, 'a-file.md') } }, ctx);
  assert.equal((await provider.check(other)).ok, false);
});

test('TC-1402 a failed write leaves no temp file, and a read of a folder gives an OrchError', async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, { 'kotlin/common.md/inner.txt': 'x' });
  const library = await makeProvider({ dir });
  const ref = { technology: 'kotlin', file: 'common.md' };
  await assert.rejects(() => library.write(ref, 'x'));
  assert.deepEqual(await readdir(join(dir, 'kotlin')), ['common.md']);
  const error = await expectOrchError(() => library.read(ref));
  assert.equal(error.kind, 'permanent');
});

describe('TC-1405 BestPracticesProvider contract', () => {
  describeBestPracticesProviderContract('library with dir (writable)', async () => makeProvider({ dir: await tempDir() }));
  describeBestPracticesProviderContract(
    'library from the pack (read only)',
    async () => makeProvider({ mode: 'service', packRoot: await tempDir() }),
    { writable: false },
  );
});

describe('TC-1405 module provider contract', () => {
  describeModuleProviderContract('best-practices-library', () => provider, { packageDir: PACKAGE_DIR });
});

test('TC-1404 check names the override folder, and warns when it is not a folder', async (t) => {
  const packRoot = await makePack(t);
  const overrideDir = await tempDir(t);
  const found = await (await makeProvider({ mode: 'service', packRoot, overrideDir })).checkSource();
  assert.equal(found.ok, true);
  assert.ok(found.message.includes(overrideDir));
  assert.equal(found.warnings, undefined);
  await writeTree(overrideDir, { 'a-file.md': 'x' });
  for (const wrong of [join(overrideDir, 'no-such-folder'), join(overrideDir, 'a-file.md')]) {
    const result = await (await makeProvider({ mode: 'service', packRoot, overrideDir: wrong })).checkSource();
    // The library is still usable, so the check does not stop the start.
    assert.equal(result.ok, true);
    assert.deepEqual(result.warnings, [`The override folder ${wrong} is not a folder, so no rule is replaced`]);
  }
});

test('TC-1402 in local mode without dir writable is false, write throws permanent and the pack does not change', async (t) => {
  const packRoot = await makePack(t);
  const library = await makeProvider({ packRoot });
  assert.equal(library.writable, false);
  const error = await expectOrchError(() => library.write({ technology: 'kotlin', file: 'common.md' }, 'x'));
  assert.equal(error.kind, 'permanent');
  assert.equal(await readFile(join(packRoot, 'kotlin', 'common.md'), 'utf8'), libraryFile('2026-10-02', COMMON_BODY));
  assert.equal((await makeProvider({ dir: await tempDir(t) })).writable, true);
  assert.equal((await makeProvider({ mode: 'service', dir: await tempDir(t) })).writable, false);
});

test('TC-1401 list gives the date of a file with a BOM or with spaces after ---', async (t) => {
  const dir = await tempDir(t);
  await writeTree(dir, {
    'kotlin/bom.md': `\uFEFF${libraryFile('2026-10-02', '')}`,
    'kotlin/spaces.md': '--- \r\nupdated: 2026-10-03\r\n---\t\r\ntext\r\n',
  });
  const library = await makeProvider({ dir });
  assert.deepEqual((await library.list()).map((ref) => ref.updated), ['2026-10-02', '2026-10-03']);
});

test('TC-1410 readWithoutOverrides gives the library file as it is, and read still applies the override', async (t) => {
  const dir = await tempDir(t);
  const overrideDir = await tempDir(t);
  await writeTree(dir, { 'kotlin/common.md': libraryFile('2026-10-02', COMMON_BODY) });
  await writeTree(overrideDir, { 'kotlin/common.md': '### BP-KOTLIN-003 Prefer data classes\nOVERRIDE text.\n' });
  const library = await makeProvider({ dir, overrideDir });
  const ref = { technology: 'kotlin', file: 'common.md' };
  assert.equal(await library.readWithoutOverrides(ref), libraryFile('2026-10-02', COMMON_BODY));
  assert.match((await library.read(ref)) ?? '', /OVERRIDE text\./);
  assert.equal(await library.readWithoutOverrides({ technology: 'kotlin', file: 'none.md' }), undefined);
  const error = await expectOrchError(() => library.readWithoutOverrides({ technology: '..', file: 'x.md' }));
  assert.equal(error.kind, 'permanent');
});
