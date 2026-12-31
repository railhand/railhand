import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { CoverageModelSchema } from '@railhand/core-api';
import { describeCoverageReaderContract, expectOrchError, tempDir, testModuleContext } from '@railhand/core-testkit';
import { JacocoReader } from '../src/reader.ts';
import { smallReport, writeBigReport, writeReport } from './helpers.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function makeReader(): Promise<JacocoReader> {
  return new JacocoReader(await testModuleContext({ moduleId: 'coverage-jacoco' }));
}

async function fixturePairs(): Promise<[string, string][]> {
  const pairs: [string, string][] = [];
  for (const file of await readdir(FIXTURES)) {
    if (!file.endsWith('.xml')) continue;
    const base = file.slice(0, -4);
    const expected = base === 'sample' ? 'expected.json' : `${base}.expected.json`;
    pairs.push([file, expected]);
  }
  return pairs;
}

describe('TC-1501 read gives the committed expected model', async () => {
  for (const [report, expected] of await fixturePairs()) {
    test(`TC-1501 ${report} equals ${expected}`, async () => {
      const model = await (await makeReader()).read(join(FIXTURES, report));
      assert.deepEqual(model, JSON.parse(await readFile(join(FIXTURES, expected), 'utf8')));
      assert.ok(CoverageModelSchema.safeParse(model).success);
    });
  }
});

test('TC-1501 a package without a name gives the plain file name as path', async (t) => {
  const xml = smallReport(
    '<package name=""><class name="Top" sourcefilename="Top.java"><method name="a" desc="()V" line="2"><counter type="LINE" missed="0" covered="1"/></method></class><sourcefile name="Top.java"><line nr="2" mi="0" ci="1" mb="0" cb="0"/></sourcefile></package>',
  );
  const model = await (await makeReader()).read(await writeReport(t, xml));
  assert.deepEqual(model.files.map((f) => f.path), ['Top.java']);
  assert.deepEqual(model.files[0]?.methods, [{ name: 'a', firstLine: 2, lastLine: 2, lineCoverage: 1 }]);
});

test('TC-1501 a line with ci 0 and mi 0 is neither covered nor missed, a partly covered line is covered', async (t) => {
  const xml = smallReport(
    '<package name="a"><sourcefile name="F.java"><line nr="1" mi="0" ci="0"/><line nr="2" mi="1" ci="1"/><line nr="3" mi="1" ci="0"/></sourcefile></package>',
  );
  const model = await (await makeReader()).read(await writeReport(t, xml));
  assert.deepEqual(model.files[0], { path: 'a/F.java', coveredLines: [2], missedLines: [3], methods: [] });
});

test('TC-1501 a method without line attribute is skipped, a method without LINE counter has coverage 0 and no complexity', async (t) => {
  const xml = smallReport(
    '<package name="a"><class name="a/F" sourcefilename="F.java"><method name="abs" desc="()V"><counter type="LINE" missed="0" covered="1"/></method><method name="x" desc="()V" line="4"></method></class><sourcefile name="F.java"><line nr="4" mi="1" ci="0"/></sourcefile></package>',
  );
  const model = await (await makeReader()).read(await writeReport(t, xml));
  assert.deepEqual(model.files[0]?.methods, [{ name: 'x', firstLine: 4, lastLine: 4, lineCoverage: 0 }]);
});

test('TC-1501 two methods on one line both end before the next method, groups are walked', async (t) => {
  const xml = smallReport(
    '<group name="g"><package name="a"><class name="a/F" sourcefilename="F.java"><method name="p" desc="()V" line="2"><counter type="LINE" missed="0" covered="1"/></method><method name="q" desc="()V" line="2"><counter type="LINE" missed="0" covered="1"/></method><method name="r" desc="()V" line="6"><counter type="LINE" missed="0" covered="1"/></method></class><sourcefile name="F.java"><line nr="2" mi="0" ci="1"/><line nr="9" mi="0" ci="1"/></sourcefile></package></group>',
  );
  const model = await (await makeReader()).read(await writeReport(t, xml));
  assert.deepEqual(model.files[0]?.methods.map((m) => [m.name, m.firstLine, m.lastLine]), [['p', 2, 5], ['q', 2, 5], ['r', 6, 9]]);
});

test('TC-1502 DOCTYPE with an external entity reads no file and keeps the entity text', async (t) => {
  const dir = await tempDir(t);
  const secret = join(dir, 'secret.txt');
  await writeFile(secret, 'TOP-SECRET', 'utf8');
  const xml = smallReport(
    '<package name="&xxe;&amp;&#65;&#x42;&unknown;"><sourcefile name="F&lt;1&gt;.java"><line nr="1" mi="0" ci="1"/></sourcefile></package>',
    `<!DOCTYPE report [<!ENTITY xxe SYSTEM "file://${secret}"> <!-- a ] > comment -->]>\n`,
  );
  const reportPath = join(dir, 'r.xml');
  await writeFile(reportPath, xml, 'utf8');
  const model = await (await makeReader()).read(reportPath);
  assert.equal(model.files[0]?.path, '&xxe;&AB&unknown;/F<1>.java');
  assert.ok(!JSON.stringify(model).includes('TOP-SECRET'));
});

test('TC-1502 comments, CDATA, processing instructions and quoted greater-than signs are handled', async (t) => {
  const xml = smallReport(
    '<!-- c --><?pi data?><package name="a>b"><![CDATA[ <not-a-tag> ]]><sourcefile name=\'F.java\'><line nr="1" mi="0" ci="1" /></sourcefile></package>',
  );
  const model = await (await makeReader()).read(await writeReport(t, xml));
  assert.equal(model.files[0]?.path, 'a>b/F.java');
});

test('TC-1503 an lcov file gives a permanent error with the path', async (t) => {
  const path = await writeReport(t, 'TN:\nSF:src/a.ts\nDA:1,1\nend_of_record\n', 'lcov.info');
  const error = await expectOrchError(async () => (await makeReader()).read(path));
  assert.equal(error.kind, 'permanent');
  assert.ok(error.message.includes(path));
});

test('TC-1503 another root element, a broken file and a missing file give permanent errors with the path', async (t) => {
  const reader = await makeReader();
  for (const text of ['<html><body/></html>', '<report><package name="a"></report>', '<report', '<!-- open', '', '<report></x>']) {
    const path = await writeReport(t, text);
    const error = await expectOrchError(() => reader.read(path));
    assert.equal(error.kind, 'permanent', text);
    assert.ok(error.message.includes(path), text);
  }
  const missing = join(await tempDir(t), 'none.xml');
  const error = await expectOrchError(() => reader.read(missing));
  assert.equal(error.kind, 'permanent');
  assert.ok(error.message.includes(missing));
});

test('TC-1504 a 20 MB report is read in at most 5 seconds', async (t) => {
  const path = await writeBigReport(t);
  assert.ok((await stat(path)).size >= 20 * 1024 * 1024);
  const reader = await makeReader();
  const start = performance.now();
  const model = await reader.read(path);
  const seconds = (performance.now() - start) / 1000;
  assert.ok(model.files.length > 1000);
  assert.ok(seconds <= 5, `reading took ${seconds.toFixed(2)} s`);
});

describe('TC-1505 CoverageReader contract', () => {
  describeCoverageReaderContract('JacocoReader', makeReader, { reportPath: join(FIXTURES, 'sample.xml') });
});

/** Reads a report with one source file and gives `name:firstLine-lastLine` of each method. The classes are given as XML. */
async function ranges(t: Parameters<typeof writeReport>[0], classes: string): Promise<string[]> {
  const xml = smallReport(`<package name="a">${classes}<sourcefile name="F.kt"><line nr="30" mi="0" ci="1"/></sourcefile></package>`);
  const model = await (await makeReader()).read(await writeReport(t, xml));
  return (model.files[0]?.methods ?? []).map((method) => `${method.name}:${String(method.firstLine)}-${String(method.lastLine)}`);
}

/** One `<class>` of `F.kt` with methods given as `[name, first line]`. */
function classXml(name: string, methods: [string, number][]): string {
  const body = methods.map(([method, line]) => `<method name="${method}" desc="()V" line="${String(line)}"/>`).join('');
  return `<class name="${name}" sourcefilename="F.kt">${body}</class>`;
}

test('TC-1501 a lambda or local function does not end the range of the outer method', async (t) => {
  for (const nested of ['lambda$run$0', 'run$lambda$0', 'run$lambda$1$lambda$0', 'run$lambda-0', 'run$check']) {
    const found = await ranges(t, classXml('a/F', [['run', 2], [nested, 5], ['next', 20]]));
    assert.deepEqual(found, ['run:2-19', `${nested}:5-19`, 'next:20-30'], nested);
  }
});

test('TC-1501 a method of an anonymous or local class does not end the range of the outer method', async (t) => {
  for (const inner of ['a/F$1', 'a/F$run$1', 'a/F$1Local', 'a/F$run$$inlined$map$1']) {
    const found = await ranges(t, classXml('a/F', [['run', 2], ['next', 20]]) + classXml(inner, [['invoke', 5], ['other', 8]]));
    assert.deepEqual(found, ['run:2-19', 'invoke:5-7', 'other:8-19', 'next:20-30'], inner);
  }
});

test('TC-1501 an internal Kotlin function and a method of a named class still end the range before them', async (t) => {
  const internal = await ranges(t, classXml('a/F', [['run', 2], ['help$app_main', 10]]));
  assert.deepEqual(internal, ['run:2-9', 'help$app_main:10-30']);
  const companion = await ranges(t, classXml('a/F', [['run', 2]]) + classXml('a/F$Companion', [['create', 10]]));
  assert.deepEqual(companion, ['run:2-9', 'create:10-30']);
});
