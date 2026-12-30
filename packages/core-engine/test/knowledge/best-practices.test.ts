import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeBestPractices, parseIndex, versionLine } from '../../src/knowledge/best-practices.ts';
import type { KnowledgeMeta } from '../../src/knowledge/types.ts';
import { checkKnowledgeFile } from '../../src/knowledge/checks.ts';
import { parseDocument } from '../../src/knowledge/frontmatter.ts';
import { META } from './helpers.ts';

const INDEX = '---\ntechnology: spring-boot\nversionModel: minor\nlines: ["4.1", "4.2"]\nlatest: 4.2.1\nchecked: 2026-10-01\nupdated: 2026-10-01\n---\n## Change log\n\n- first\n';
const COMMON = '---\nupdated: 2026-10-02\n---\n## Rules\n\n### BP-SPRING-001 Use constructor injection\nText one.\n\n### BP-SPRING-002 Avoid field injection\nText two.\n\n## Change log\n\n- first\n';
const LINE = '---\nupdated: 2026-10-03\n---\n### BP-SPRING-4.1-001 Use the new client\nText three.\n\n## Change log\n\n- first\n';

const MERGE_META: KnowledgeMeta = {
  ...META,
  kind: 'best-practices',
  technology: 'spring-boot',
  technologyVersion: '4.1.3',
  provider: 'library',
  libraryFiles: ['spring-boot/common.md@2026-10-02', 'spring-boot/4.1.md@2026-10-03'],
};

test('TC-516 the version line comes from the index: minor gives 4.1 and major gives 21', () => {
  const index = parseIndex(INDEX);
  assert.ok(index);
  assert.deepEqual(versionLine(index, '4.1.3'), { line: '4.1' });
  const major = parseIndex('---\ntechnology: java\nversionModel: major\nlines: ["17", "21"]\nupdated: 2026-10-01\n---\n');
  assert.ok(major);
  assert.deepEqual(versionLine(major, '21.0.4'), { line: '21' });
  assert.deepEqual(versionLine(major, 'v17'), { line: '17' });
});

test('TC-517 a newer version uses the newest older line and an older version only common', () => {
  const index = parseIndex(INDEX);
  assert.ok(index);
  assert.deepEqual(versionLine(index, '4.3.0'), { line: '4.3', fallback: '4.2' });
  assert.deepEqual(versionLine(index, '4.15.0'), { line: '4.15', fallback: '4.2' });
  assert.deepEqual(versionLine(index, '3.9.1'), { line: '3.9' });
  assert.deepEqual(versionLine(index, 'unknown'), { line: 'unknown' });
});

test('TC-516 the merge writes one file with the common rules first and a valid structure', () => {
  const index = parseIndex(INDEX);
  assert.ok(index);
  const text = mergeBestPractices(index, COMMON, LINE, MERGE_META);
  assert.ok(text.indexOf('BP-SPRING-001') < text.indexOf('BP-SPRING-4.1-001'));
  assert.equal(text.includes('## Rules'), true);
  assert.deepEqual(checkKnowledgeFile(text, 'best-practices', 20), []);
  const doc = parseDocument(text);
  assert.deepEqual(doc?.data.libraryFiles, MERGE_META.libraryFiles);
  assert.equal(doc?.data.technologyVersion, '4.1.3');
  assert.equal((text.match(/## Change log/g) ?? []).length, 1);
});

test('TC-516 the merge works with only the common file', () => {
  const index = parseIndex(INDEX);
  assert.ok(index);
  const text = mergeBestPractices(index, COMMON, undefined, MERGE_META);
  assert.equal(text.includes('BP-SPRING-4.1-001'), false);
  assert.ok(text.includes('BP-SPRING-002'));
});

test('TC-516 an index without a technology or with a bad version model is refused', () => {
  assert.equal(parseIndex('no front matter'), undefined);
  assert.equal(parseIndex('---\ntechnology: x\nversionModel: weird\nlines: []\n---\n'), undefined);
  assert.equal(parseIndex('---\nversionModel: minor\nlines: []\n---\n'), undefined);
});

test('TC-530 a version with only the major number takes the newest line of that major', () => {
  const index = parseIndex('---\ntechnology: spring-boot\nversionModel: minor\nlines: ["3.5", "4.0", "4.1"]\nupdated: 2026-10-01\n---\n');
  assert.ok(index);
  for (const version of ['4', '4.x', 'v4']) assert.deepEqual(versionLine(index, version), { line: '4.1' }, version);
  assert.deepEqual(versionLine(index, '3'), { line: '3.5' });
  assert.deepEqual(versionLine(index, '4.0'), { line: '4.0' }, 'a version with a minor number keeps its line');
  // A major without a line keeps the rule of an unknown line.
  assert.deepEqual(versionLine(index, '5'), { line: '5', fallback: '4.1' });
  assert.deepEqual(versionLine(index, '2'), { line: '2' });
});
