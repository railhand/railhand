import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LibraryFileRef } from '@railhand/core-api';
import { runGit, tempDir } from '@railhand/core-testkit';
import { bestPracticesCommand } from '../../src/commands/best-practices.ts';
import type { BestPracticesCommandDeps } from '../../src/commands/best-practices.ts';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { knowledge, libraryFile, makeRig, MemoryProvider, profileText, REPO, springLibrary, STORY } from '../knowledge/service-helpers.ts';
import type { Rig } from '../knowledge/service-helpers.ts';
import { output } from './helpers.ts';

class Writable extends MemoryProvider {
  written: string[] = [];
  write(ref: LibraryFileRef, content: string): Promise<void> {
    this.files.set(`${ref.technology}/${ref.file}`, content);
    this.written.push(`${ref.technology}/${ref.file}`);
    return Promise.resolve();
  }
}

function depsOf(rig: Rig, extra: Partial<BestPracticesCommandDeps> = {}): BestPracticesCommandDeps {
  const config = CoreConfigSchema.parse({});
  const provider = new Writable();
  provider.files = rig.provider.files;
  return {
    workDir: rig.root,
    mode: 'local',
    config: { knowledge: config.knowledge, bestPractices: config.bestPractices },
    clock: rig.clock,
    provider,
    webSearch: true,
    units: rig.units,
    scan: () => Promise.resolve({ clean: true }),
    ...extra,
  };
}

test('TC-520 best-practices status prints the lines, the age of each file and the missing and old files', async (t) => {
  const rig = await makeRig(t, {}, springLibrary('2026-06-01'));
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies: [{ name: 'spring-boot', version: '4.3.0' }, { name: 'kotlin', version: '2.2.20' }] }) }) }];
  await rig.service.prepare(REPO, STORY);
  const io = output();
  assert.equal(await bestPracticesCommand(['status'], depsOf(rig), io), 0);
  const text = io.lines.join('\n');
  assert.match(text, /demo-service/);
  assert.match(text, /spring-boot 4\.3\.0: line 4\.3, lines in the library 4\.1, 4\.2/);
  assert.match(text, /spring-boot\/common\.md\s+updated 2026-06-01\s+149 days old/);
  assert.match(text, /MISSING spring-boot\/4\.3\.md/);
  assert.match(text, /MISSING kotlin: no library files/);
  assert.match(text, /OLD spring-boot\/common\.md/);
});

test('TC-520 best-practices status works when no repository has knowledge', async (t) => {
  const rig = await makeRig(t);
  const io = output();
  assert.equal(await bestPracticesCommand(['status'], depsOf(rig), io), 0);
  assert.match(io.lines.join('\n'), /No repository has knowledge yet/);
});

test('TC-521 update exits with code 2 in service mode, without web search and without a provider', async (t) => {
  const rig = await makeRig(t);
  const service = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin'], depsOf(rig, { mode: 'service' }), service), 2);
  assert.match(service.errors.join('\n'), /only in local mode/);
  const noSearch = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin'], depsOf(rig, { webSearch: false }), noSearch), 2);
  assert.match(noSearch.errors.join('\n'), /web search/);
  const none = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin'], { ...depsOf(rig), provider: undefined }, none), 2);
  assert.match(none.errors.join('\n'), /no best-practices provider/);
  assert.equal(rig.units.count('update'), 0);
});

test('TC-521 update needs a technology or --all, and a version for a new technology', async (t) => {
  const rig = await makeRig(t);
  const io = output();
  assert.equal(await bestPracticesCommand(['update'], depsOf(rig), io), 2);
  assert.equal(await bestPracticesCommand(['update', 'kotlin'], depsOf(rig), io), 2);
  assert.match(io.errors.join('\n'), /--version/);
});

async function gitLibrary(t: Parameters<typeof tempDir>[0]): Promise<{ dir: string; provider: Writable }> {
  const dir = await tempDir(t);
  const provider = new Writable();
  const old = libraryFile('2026-10-01', '### BP-KOTLIN-001 Use val\nOld text.\n');
  provider.files.set('kotlin/common.md', old);
  await mkdir(join(dir, 'kotlin'), { recursive: true });
  await writeFile(join(dir, 'kotlin', 'common.md'), old);
  await runGit(['init', '-b', 'main', dir]);
  await runGit(['add', '.'], { cwd: dir });
  await runGit(['commit', '-m', 'first'], { cwd: dir });
  provider.write = async (ref, content) => {
    provider.written.push(`${ref.technology}/${ref.file}`);
    await mkdir(dirname(join(dir, ref.technology, ref.file)), { recursive: true });
    await writeFile(join(dir, ref.technology, ref.file), content);
  };
  return { dir, provider };
}

test('TC-522 update writes the files through the provider, prints git diff and never touches workDir or its lock', async (t) => {
  const rig = await makeRig(t);
  const { dir, provider } = await gitLibrary(t);
  rig.units.updateQueue = [
    {
      ok: true,
      result: {
        changed: true,
        files: [
          { path: 'kotlin/common.md', content: libraryFile('2000-01-01', '### BP-KOTLIN-001 Use val\nNew text.\n') },
          { path: 'kotlin/2.2.md', content: libraryFile('2000-01-01', '### BP-KOTLIN-2.2-001 Use the new API\nText.\n') },
        ],
        changeLogLine: 'Checked the release notes',
      },
    },
  ];
  const io = output();
  const code = await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], depsOf(rig, { provider, libraryDir: dir }), io);
  assert.equal(code, 0, io.errors.join('\n'));
  assert.deepEqual(provider.written.sort(), ['kotlin/2.2.md', 'kotlin/common.md']);
  const common = await readFile(join(dir, 'kotlin', 'common.md'), 'utf8');
  assert.match(common, /New text/);
  assert.match(common, /updated: 2026-10-28/);
  assert.match(common, /- 2026-10-28: Checked the release notes/);
  const text = io.lines.join('\n');
  assert.match(text, /-Old text\./);
  assert.match(text, /\+New text\./);
  assert.match(text, /Written: kotlin\/2\.2\.md/);
  await assert.rejects(stat(join(rig.root, '.lock')));
  const call = rig.units.calls.find((entry) => entry.unit === 'update')?.call;
  assert.equal(call?.variables.technology, 'kotlin');
  assert.equal(call.variables.versionLine, '2.2');
  assert.match(call.variables.currentFile ?? '', /does not exist/);
  assert.equal(call.sourceDir, undefined);
});

test('TC-522 a file that fails the checks stops the update and nothing is written', async (t) => {
  const rig = await makeRig(t);
  const { provider } = await gitLibrary(t);
  rig.units.updateQueue = [{ ok: true, result: { changed: true, files: [{ path: 'kotlin/common.md', content: libraryFile('2000-01-01', 'no rule https://x.example\n') }] } }];
  const io = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], depsOf(rig, { provider }), io), 1);
  assert.deepEqual(provider.written, []);
  assert.match(io.errors.join('\n'), /kotlin\/common\.md was not saved/);
});

test('TC-540 a best-practices pack file keeps its 20 KB limit when knowledge.maxFileKb is 40', async (t) => {
  const rig = await makeRig(t);
  const { provider } = await gitLibrary(t);
  const config = CoreConfigSchema.parse({ knowledge: { maxFileKb: 40 } });
  const big = libraryFile('2000-01-01', `### BP-KOTLIN-001 Use val\n${'x'.repeat(21 * 1024)}\n`);
  rig.units.updateQueue = [{ ok: true, result: { changed: true, files: [{ path: 'kotlin/common.md', content: big }] } }];
  const io = output();
  const deps = depsOf(rig, { provider, config: { knowledge: config.knowledge, bestPractices: config.bestPractices } });
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], deps, io), 1);
  assert.match(io.errors.join('\n'), /kotlin\/common\.md was not saved: .*The file has \d+ bytes, the limit is 20480 bytes/);
  assert.deepEqual(provider.written, []);
});

test('TC-522 a path outside the library layout, a failed unit and a read only provider are errors', async (t) => {
  const rig = await makeRig(t);
  const { provider } = await gitLibrary(t);
  rig.units.updateQueue = [{ ok: true, result: { changed: true, files: [{ path: '../evil.md', content: 'x' }] } }];
  const bad = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], depsOf(rig, { provider }), bad), 1);
  assert.match(bad.errors.join('\n'), /not a library path/);
  rig.units.updateQueue = [{ ok: false, message: 'agent failed' }];
  const failed = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], depsOf(rig, { provider }), failed), 1);
  rig.units.updateQueue = [{ ok: true, result: { changed: false, files: [] } }];
  const same = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], depsOf(rig, { provider }), same), 0);
  assert.match(same.lines.join('\n'), /No change/);
  const readOnly = new Writable();
  readOnly.write = () => Promise.reject(Object.assign(new Error('best-practices source is read only'), { kind: 'permanent' }));
  rig.units.updateQueue = [{ ok: true, result: { changed: true, files: [{ path: 'kotlin/common.md', content: libraryFile('2000-01-01', '### BP-KOTLIN-001 Rule\nText.\n') }] } }];
  const locked = output();
  assert.equal(await bestPracticesCommand(['update', 'kotlin', '--version', '2.2'], depsOf(rig, { provider: readOnly }), locked), 2);
  assert.match(locked.errors.join('\n'), /read only/);
});

test('TC-521 update stops before the agent run when the provider says it is read only', async (t) => {
  const rig = await makeRig(t, {}, springLibrary());
  const provider = Object.assign(new Writable(), { writable: false });
  provider.files = rig.provider.files;
  const io = output();
  assert.equal(await bestPracticesCommand(['update', 'spring-boot'], depsOf(rig, { provider }), io), 2);
  assert.match(io.errors.join('\n'), /read only/);
  assert.match(io.errors.join('\n'), /bestPracticesLibrary\.dir/);
  assert.equal(rig.units.count('update'), 0);
  assert.deepEqual(provider.written, []);
});

test('TC-522 update --all runs once for each technology of the library', async (t) => {
  const rig = await makeRig(t, {}, springLibrary());
  const io = output();
  assert.equal(await bestPracticesCommand(['update', '--all'], depsOf(rig), io), 0);
  assert.equal(rig.units.count('update'), 1);
  const call = rig.units.calls.find((entry) => entry.unit === 'update')?.call;
  assert.equal(call?.variables.technology, 'spring-boot');
  assert.equal(call.variables.versionLine, '4.2');
});

test('TC-520 status uses the same line as the merge for an empty version and for a phrase', async (t) => {
  const rig = await makeRig(t, {}, springLibrary());
  rig.provider.files.set('spring-boot/4.2.md', libraryFile('2026-10-04', '### BP-SPRING-4.2-001 Newer rule\nText.\n'));
  for (const file of ['index.md', 'common.md', '4.1.md', '4.2.md']) {
    const text = rig.provider.files.get(`spring-boot/${file}`) ?? '';
    rig.provider.files.set(`kotlin/${file}`, text.replace('technology: spring-boot', 'technology: kotlin'));
  }
  const technologies = [{ name: 'spring-boot', version: '' }, { name: 'kotlin', version: 'Kotlin 4.1 (from build.gradle)' }];
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies }) }) }];
  await rig.service.prepare(REPO, STORY);
  const io = output();
  assert.equal(await bestPracticesCommand(['status'], depsOf(rig), io), 0);
  const text = io.lines.join('\n');
  assert.match(text, /spring-boot \(unknown version\): line 4\.2, /);
  assert.match(text, /kotlin Kotlin 4\.1 \(from build\.gradle\): line 4\.1, /);
  assert.match(text, /spring-boot\/4\.2\.md\s+updated 2026-10-04/);
  assert.match(text, /kotlin\/4\.1\.md\s+updated 2026-10-02/);
  assert.doesNotMatch(text, /MISSING/);
});

test('TC-520 status names a listed line without a file as missing', async (t) => {
  const rig = await makeRig(t, {}, springLibrary());
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { technologies: [{ name: 'spring-boot', version: '4.2.0' }] }) }) }];
  await rig.service.prepare(REPO, STORY);
  const io = output();
  await bestPracticesCommand(['status'], depsOf(rig), io);
  assert.match(io.lines.join('\n'), /MISSING spring-boot\/4\.2\.md \(4\.1\.md is used\)/);
});

const kotlinIndex = (lines: string[], versionModel = 'minor'): string =>
  `---\ntechnology: kotlin\nversionModel: ${versionModel}\nlines: [${lines.map((line) => `"${line}"`).join(', ')}]\nupdated: 2026-10-01\n---\n## Change log\n\n- first\n`;
const kotlinRules = (id: string): string => libraryFile('2026-10-01', `### ${id} A rule\nText.\n`);

/** Runs `update kotlin` with a library that lists 2.3 (without a file) and 2.4, and with the files that the agent gives. */
async function updateKotlin(t: Parameters<typeof makeRig>[0], files: { path: string; content: string }[]): Promise<{ code: number; errors: string; written: string[] }> {
  const rig = await makeRig(t);
  const provider = new Writable();
  provider.files.set('kotlin/index.md', kotlinIndex(['2.3', '2.4']));
  provider.files.set('kotlin/common.md', kotlinRules('BP-KOTLIN-001'));
  provider.files.set('kotlin/2.4.md', kotlinRules('BP-KOTLIN-2.4-001'));
  rig.units.updateQueue = [{ ok: true, result: { changed: true, files } }];
  const io = output();
  const code = await bestPracticesCommand(['update', 'kotlin', '--version', '2.5'], depsOf(rig, { provider }), io);
  return { code, errors: io.errors.join('\n'), written: provider.written };
}

const NEW_LINE = { path: 'kotlin/2.5.md', content: kotlinRules('BP-KOTLIN-2.5-001') };
const newIndex = (lines: string[], versionModel?: string): { path: string; content: string } => ({ path: 'kotlin/index.md', content: kotlinIndex(lines, versionModel) });

const BROKEN_UPDATES: [string, { path: string; content: string }[], RegExp][] = [
  ['an index that the engine cannot read', [newIndex(['2.3', '2.4'], 'Minor')], /index\.md.*cannot read/],
  ['a new listed line without a file', [newIndex(['2.3', '2.4', '2.5'])], /2\.5\.md is missing/],
  ['a line file that the index does not list', [NEW_LINE], /2\.5\.md is not in lines of index\.md/],
  ['an index without a line that has a file', [newIndex(['2.3', '2.5']), NEW_LINE], /2\.4\.md is not in lines of index\.md/],
];

for (const [name, files, error] of BROKEN_UPDATES) {
  test(`TC-522 ${name} stops the update`, async (t) => {
    const result = await updateKotlin(t, files);
    assert.equal(result.code, 1);
    assert.match(result.errors, error);
    assert.deepEqual(result.written, []);
  });
}

test('TC-522 a new line with its file and its entry in the index is written, an old entry without a file stays allowed', async (t) => {
  const result = await updateKotlin(t, [newIndex(['2.3', '2.4', '2.5']), NEW_LINE]);
  assert.equal(result.code, 0, result.errors);
  assert.deepEqual(result.written, ['kotlin/index.md', 'kotlin/2.5.md']);
});

test('TC-546 update without --version takes the line with the highest number, and --all refuses --version', async (t) => {
  const rig = await makeRig(t);
  rig.provider.files.clear();
  rig.provider.files.set('kotlin/index.md', '---\ntechnology: kotlin\nversionModel: minor\nlines: ["2.2", "2.10", "2.9"]\nupdated: 2026-10-01\n---\n## Change log\n\n- first\n');
  assert.equal(await bestPracticesCommand(['update', 'kotlin'], depsOf(rig), output()), 0);
  assert.equal(rig.units.calls.find((entry) => entry.unit === 'update')?.call.variables.versionLine, '2.10');
  // A version line belongs to one technology.
  const io = output();
  assert.equal(await bestPracticesCommand(['update', '--all', '--version', '2.2'], depsOf(rig), io), 2);
  assert.match(io.errors.join('\n'), /Usage: railhand best-practices update <technology> \[--version <line>\] \| --all/);
  assert.equal(rig.units.count('update'), 1);
});

/** A provider with override rules: `read` gives the text with the override, `readWithoutOverrides` gives the stored text. */
class Overridden extends Writable {
  override async read(ref: LibraryFileRef): Promise<string | undefined> {
    const stored = await this.readWithoutOverrides(ref);
    return stored?.replaceAll('Shared text.', 'OVERRIDE text.');
  }

  readWithoutOverrides(ref: LibraryFileRef): Promise<string | undefined> {
    return super.read(ref);
  }
}

/** Runs `update kotlin` with the given provider and gives the texts that the agent got. */
async function textsForTheAgent(t: Parameters<typeof makeRig>[0], provider: Writable): Promise<string[]> {
  const rig = await makeRig(t);
  provider.files.set('kotlin/index.md', `${kotlinIndex(['2.3'])}### BP-KOTLIN-900 In the index\nShared text.\n`);
  provider.files.set('kotlin/common.md', libraryFile('2026-10-01', '### BP-KOTLIN-001 A rule\nShared text.\n'));
  provider.files.set('kotlin/2.3.md', libraryFile('2026-10-01', '### BP-KOTLIN-2.3-001 A rule\nShared text.\n'));
  assert.equal(await bestPracticesCommand(['update', 'kotlin'], depsOf(rig, { provider }), output()), 0);
  const call = rig.units.calls.find((entry) => entry.unit === 'update')?.call;
  assert.ok(call);
  assert.equal(call.variables.versionLine, '2.3');
  return [...(call.contextFiles ?? []).map((file) => file.content ?? ''), call.variables.currentFile ?? ''];
}

test('TC-1411 update gives the agent the library files without the override rules', async (t) => {
  const texts = await textsForTheAgent(t, new Overridden());
  assert.equal(texts.length, 3);
  for (const text of texts) {
    assert.match(text, /Shared text\./);
    assert.doesNotMatch(text, /OVERRIDE/);
  }
});

test('TC-1412 update reads with read when the provider has no readWithoutOverrides', async (t) => {
  const texts = await textsForTheAgent(t, new Writable());
  assert.equal(texts.length, 3);
  for (const text of texts) assert.match(text, /Shared text\./);
});
