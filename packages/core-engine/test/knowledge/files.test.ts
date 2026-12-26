import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { appendChangeLog, parseDocument, renderDocument, setSection, withMeta } from '../../src/knowledge/frontmatter.ts';
import { checkBeforeSave, checkKnowledgeFile } from '../../src/knowledge/checks.ts';
import { KnowledgeStore } from '../../src/knowledge/files.ts';
import { META, standardsFile } from './helpers.ts';

const clean = (): Promise<{ clean: boolean }> => Promise.resolve({ clean: true });

test('TC-508 a good standards file has no finding', () => {
  assert.deepEqual(checkKnowledgeFile(standardsFile(), 'standards', 20), []);
});

test('TC-538 the default knowledge file limit is 40 KB and accepts a 20761-byte limitations file', () => {
  const maxKb = CoreConfigSchema.parse({}).knowledge.maxFileKb;
  assert.equal(maxKb, 40);
  const base = renderDocument(
    { ...META, kind: 'limitations' },
    '# Limitations\n\n## Rules\n\n### LIM-001 Keep the rule short\nUse short text.\n\n## Change log\n\n- 2026-10-20: first version\n',
  );
  const filler = 'v'.repeat(20761 - Buffer.byteLength(base) - 2);
  const text = base.replace('## Change log', `${filler}\n\n## Change log`);
  assert.equal(Buffer.byteLength(text), 20761);
  assert.deepEqual(checkKnowledgeFile(text, 'limitations', maxKb), []);
  assert.equal(CoreConfigSchema.parse({ knowledge: { maxFileKb: 32 } }).knowledge.maxFileKb, 32);
});

test('TC-508 rule IDs as list items also pass', () => {
  const list = renderDocument(
    { ...META },
    '# Standards\n\n## Rules\n\n- STD-001: Use ktlint. Reason: style.\n\n## Change log\n\n- 2026-10-20: first version\n',
  );
  assert.deepEqual(checkKnowledgeFile(list, 'standards', 20), []);
});

test('TC-508 a file without a change log, one over the size, one with a link and one with a leak give four findings', async () => {
  const noLog = standardsFile().replace(/## Change log[\s\S]*$/, '');
  const big = standardsFile() + 'x'.repeat(21 * 1024);
  const link = standardsFile() + '\nSee https://x.example for more.\n';
  const leak = standardsFile() + '\nkey AKIAFAKEFAKEFAKE\n';
  const scan = async (dir: string): Promise<{ clean: boolean; message?: string }> => {
    const [name = ''] = await readdir(dir);
    const text = await readFile(join(dir, name), 'utf8');
    return text.includes('AKIAFAKE') ? { clean: false, message: 'gitleaks found a secret' } : { clean: true };
  };
  assert.deepEqual((await checkBeforeSave(noLog, 'standards', 20, scan)).map((finding) => finding.code), ['section']);
  assert.deepEqual((await checkBeforeSave(big, 'standards', 20, scan)).map((finding) => finding.code), ['size']);
  assert.deepEqual((await checkBeforeSave(link, 'standards', 20, scan)).map((finding) => finding.code), ['link']);
  assert.deepEqual((await checkBeforeSave(leak, 'standards', 20, scan)).map((finding) => finding.code), ['secret']);
});

test('TC-508 missing front matter keys, a wrong kind and missing rule IDs are findings', () => {
  const findings = checkKnowledgeFile('---\ntype: repo-knowledge\nkind: profile\n---\n## Rules\n\nnothing\n\n## Change log\n', 'standards', 20);
  const codes = findings.map((finding) => finding.code);
  assert.ok(codes.includes('property'));
  assert.ok(codes.includes('rule-ids'));
  assert.ok(findings.some((finding) => finding.message.includes('kind')));
  assert.deepEqual(checkKnowledgeFile('no front matter', 'glossary', 20).map((finding) => finding.code), ['front-matter', 'section']);
});

test('TC-508 best practices may be twice as large and need the technology keys', () => {
  const body = '## Rules\n\n### BP-KOTLIN-001 Use val\nText\n\n## Change log\n\n- 2026-10-20: first\n';
  const meta = { ...META, kind: 'best-practices', technology: 'kotlin', technologyVersion: '2.2.20', provider: 'library', libraryFiles: ['kotlin/common.md@2026-10-01'] };
  const text = renderDocument(meta, body + 'y'.repeat(30 * 1024));
  assert.deepEqual(checkKnowledgeFile(text, 'best-practices', 20), []);
  const missing = renderDocument({ ...meta, technology: undefined }, body);
  assert.ok(checkKnowledgeFile(missing, 'best-practices', 20).some((finding) => finding.message.includes('technology')));
});

test('TC-2103 library files need only updated, rule IDs and a change log', () => {
  const rule = '---\nupdated: 2026-10-01\n---\n### BP-KOTLIN-001 Use val\nText\n\n## Change log\n\n- first\n';
  assert.deepEqual(checkKnowledgeFile(rule, 'library', 20), []);
  assert.ok(checkKnowledgeFile('---\nupdated: 2026-10-01\n---\n## Change log\n', 'library', 20).some((finding) => finding.code === 'rule-ids'));
  assert.deepEqual(checkKnowledgeFile('---\nupdated: 2026-10-01\ntechnology: kotlin\n---\n## Change log\n', 'library-index', 20), []);
});

test('TC-508 checkBeforeSave works without a scanner finding', async () => {
  assert.deepEqual(await checkBeforeSave(standardsFile(), 'standards', 20, clean), []);
});

test('TC-505 front matter helpers keep the agent keys and set the orchestrator keys', () => {
  const agent = '---\nlanguages: [kotlin]\nkind: wrong\nupdated: old\n---\n# Profile\n';
  const text = withMeta(agent, { ...META, kind: 'profile' });
  const doc = parseDocument(text);
  assert.equal(doc?.data.kind, 'profile');
  assert.equal(doc.data.updated, META.updated);
  assert.deepEqual(doc.data.languages, ['kotlin']);
  assert.equal(Object.keys(doc.data)[0], 'type');
  assert.equal(parseDocument('no front matter'), undefined);
  assert.equal(parseDocument('---\n: [bad\n---\nx'), undefined);
});

test('TC-514 appendChangeLog adds the line at the end of the section and setSection replaces a section', () => {
  const body = '## Rules\n\nr\n\n## Change log\n\n- 2026-10-01: first\n\n## Other\n\nz\n';
  const changed = appendChangeLog(body, '2026-10-20: second');
  assert.match(changed, /- 2026-10-01: first\n- 2026-10-20: second\n/);
  assert.ok(changed.indexOf('second') < changed.indexOf('## Other'));
  const replaced = setSection('## Rules\n\nr\n\n## Change log\n\n- a\n', 'Differences', '- one');
  assert.match(replaced, /## Differences\n\n- one\n\n## Change log/);
  const again = setSection(replaced, 'Differences', '- two');
  assert.match(again, /## Differences\n\n- two\n\n## Change log/);
  assert.equal(again.includes('- one'), false);
});

test('TC-510 the store reads, writes atomically and archives into history', async (t) => {
  const dir = await tempDir(t);
  const store = new KnowledgeStore(join(dir, 'knowledge'));
  assert.equal(await store.read('standards.md'), undefined);
  await store.write('standards.md', standardsFile());
  const file = await store.read('standards.md');
  assert.equal(file?.meta?.updated, META.updated);
  await store.archive('standards.md', 'later');
  assert.equal(await store.read('standards.md'), undefined);
  assert.ok((await readFile(join(dir, 'knowledge', 'history', 'standards-2026-10-20T00-00-00Z.md'), 'utf8')).includes('STD-001'));
  await mkdir(join(dir, 'knowledge', 'best-practices'), { recursive: true });
  await writeFile(join(dir, 'knowledge', 'best-practices', 'kotlin.md'), standardsFile());
  assert.deepEqual(await store.listBestPractices(), ['kotlin']);
});
