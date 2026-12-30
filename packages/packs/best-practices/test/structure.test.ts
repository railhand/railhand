import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { parseDocument, parseIndex, versionLine } from '@railhand/core-engine';
import { PACK_ROOT, TECHNOLOGIES, headings, packFiles, ruleHeadings } from './helpers.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function read(folder: string, file: string): string {
  const found = packFiles().find((item) => item.folder === folder && item.file === file);
  assert.ok(found, `${folder}/${file} exists`);
  return found.text;
}

describe('TC-2101 structure of the pack', () => {
  test('TC-2101 the pack has the 9 technology folders of D-06 and the owner decision for junit', () => {
    const folders = readdirSync(PACK_ROOT).filter((name) => statSync(join(PACK_ROOT, name)).isDirectory() && TECHNOLOGIES.some((item) => item.folder === name));
    assert.deepEqual(folders.sort(), TECHNOLOGIES.map((item) => item.folder).sort());
  });

  for (const { folder, tech, model } of TECHNOLOGIES) {
    test(`TC-2101 ${folder} has a valid index.md (AC-2101.2)`, () => {
      const text = read(folder, 'index.md');
      const front = parseDocument(text)?.data ?? {};
      for (const key of ['technology', 'versionModel', 'lines', 'latest', 'checked', 'updated']) {
        assert.notEqual(front[key], undefined, `front matter key ${key}`);
      }
      const index = parseIndex(text);
      assert.ok(index, 'parseIndex accepts the file');
      assert.equal(index.technology, folder);
      assert.equal(index.versionModel, model);
      assert.ok(index.lines.length > 0, 'at least one line');
      assert.match(index.checked ?? '', DATE);
      assert.equal(new Set(index.lines).size, index.lines.length, 'lines are unique');
    });

    test(`TC-2101 ${folder} keeps the latest version line and its file (AC-2101.3)`, () => {
      const index = parseIndex(read(folder, 'index.md'));
      assert.ok(index);
      const found = versionLine(index, index.latest ?? '');
      assert.equal(found.fallback, undefined, `latest ${String(index.latest)} has no line of its own in the pack`);
      assert.ok(index.lines.includes(found.line), `lines has the line ${found.line} of latest ${String(index.latest)}`);
      assert.equal(index.lines.at(-1), found.line, 'the latest line is the last line of the list');
      assert.ok(existsSync(join(PACK_ROOT, folder, `${found.line}.md`)), `${folder}/${found.line}.md exists`);
    });

    test(`TC-2101 ${folder} has common.md and one file per line, with rule IDs of the right shape`, () => {
      const index = parseIndex(read(folder, 'index.md'));
      assert.ok(index);
      const names = packFiles().filter((item) => item.folder === folder).map((item) => item.file).sort();
      assert.deepEqual(names, ['common.md', 'index.md', ...index.lines.map((line) => `${line}.md`)].sort());
      const common = ruleHeadings(read(folder, 'common.md'));
      assert.ok(common.length >= 8, 'common.md has at least 8 rules');
      for (const rule of common) assert.match(rule.id, new RegExp(`^BP-${tech}-\\d{3}$`));
      for (const line of index.lines) {
        const rules = ruleHeadings(read(folder, `${line}.md`));
        assert.ok(rules.length >= 3, `${line}.md has at least 3 rules`);
        for (const rule of rules) assert.match(rule.id, new RegExp(`^BP-${tech}-${line.replaceAll('.', '\\.')}-\\d{3}$`));
      }
    });
  }

  test('TC-2101 rule IDs are unique in the whole pack and every rule has a good and a bad example (AC-2102.1)', () => {
    const seen = new Set<string>();
    for (const file of packFiles().filter((item) => item.file !== 'index.md')) {
      for (const rule of ruleHeadings(file.text)) {
        assert.ok(!seen.has(rule.id), `duplicate rule ID ${rule.id}`);
        seen.add(rule.id);
        assert.match(rule.block, /^Good:/m, `${rule.id} has a Good example`);
        assert.match(rule.block, /^Bad:/m, `${rule.id} has a Bad example`);
      }
    }
    assert.ok(seen.size >= 100, 'the pack has at least 100 rules');
  });

  test('TC-2101 each non-index file has front matter with technology and an updated date', () => {
    for (const file of packFiles()) {
      const data = parseDocument(file.text)?.data;
      assert.ok(data, `${file.folder}/${file.file} has front matter`);
      assert.equal(data.technology, file.folder);
      assert.match(String(data.updated), DATE);
    }
  });

  test('TC-2101 the history folders, when present, hold only Markdown files', () => {
    for (const { folder } of TECHNOLOGIES) {
      const history = join(PACK_ROOT, folder, 'history');
      if (!existsSync(history)) continue;
      assert.ok(readdirSync(history).every((name) => name.endsWith('.md')));
    }
  });
});

test('TC-2101 every folder with an index.md is in the list TECHNOLOGIES, so no technology folder is left untested', () => {
  const withIndex = readdirSync(PACK_ROOT).filter((name) => existsSync(join(PACK_ROOT, name, 'index.md')));
  assert.deepEqual(withIndex.sort(), TECHNOLOGIES.map((item) => item.folder).sort());
});

for (const { folder, tech } of TECHNOLOGIES) {
  test(`TC-2101 ${folder}: each ### heading is a rule with the ID of its file, and the ## headings are Rules and Change log`, () => {
    const index = parseIndex(read(folder, 'index.md'));
    assert.ok(index);
    for (const name of ['common', ...index.lines]) {
      const text = read(folder, `${name}.md`);
      const line = name === 'common' ? '' : `${name.replaceAll('.', '\\.')}-`;
      // A heading with a mistyped ID is not seen as a rule, so the other checks would not look at it.
      for (const heading of headings(text, 3)) assert.match(heading, new RegExp(`^### BP-${tech}-${line}\\d{3} `), `${name}.md`);
      // The merge copies the rules only up to the next `##` heading.
      assert.deepEqual(headings(text, 2), ['## Rules', '## Change log'], `${name}.md`);
    }
  });
}
