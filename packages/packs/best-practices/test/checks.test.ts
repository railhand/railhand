import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ManifestSchema } from '@railhand/core-api';
import { checkKnowledgeFile, describeFindings, mergeBestPractices, parseIndex, versionLine } from '@railhand/core-engine';
import type { CheckKind } from '@railhand/core-engine';
import { PACK_ROOT, TECHNOLOGIES, packFiles, ruleHeadings } from './helpers.ts';

const MAX_KB = 20;
const SECRET_PATTERNS: readonly RegExp[] = [
  /AKIA[0-9A-Z]{16}/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /xox[abp]-[A-Za-z0-9-]{10,}/,
  /(?:password|secret|token|api[_-]?key)\s*[:=]\s*["'][^"'\s]{8,}["']/i,
];

describe('TC-2103 files of the pack pass the knowledge checks', () => {
  for (const file of packFiles()) {
    test(`TC-2103 ${file.folder}/${file.file} passes checkKnowledgeFile`, () => {
      const kind: CheckKind = file.file === 'index.md' ? 'library-index' : 'library';
      const findings = checkKnowledgeFile(file.text, kind, MAX_KB);
      assert.deepEqual(findings, [], describeFindings(findings));
    });

    test(`TC-2103 ${file.folder}/${file.file} is under 20 KB, has no link and no secret`, () => {
      assert.ok(Buffer.byteLength(file.text) <= MAX_KB * 1024);
      assert.doesNotMatch(file.text, /https?:\/\//i);
      assert.doesNotMatch(file.text, /—/, 'no long dash');
      for (const pattern of SECRET_PATTERNS) assert.doesNotMatch(file.text, pattern);
    });
  }

  for (const { folder } of TECHNOLOGIES) {
    test(`TC-2103 ${folder}: the merge of common.md and the latest line passes the best-practices check`, () => {
      const text = (name: string): string => readFileSync(join(PACK_ROOT, folder, name), 'utf8');
      const index = parseIndex(text('index.md'));
      assert.ok(index);
      const latest = index.lines.at(-1) ?? '';
      const meta = {
        type: 'repo-knowledge' as const, kind: 'best-practices' as const, repository: 'demo', created: '2026-10-29T00:00:00Z',
        updated: '2026-10-29T00:00:00Z', validated: '2026-10-29T00:00:00Z', sourceCommit: 'abc', inputsHash: 'def',
        technology: folder, technologyVersion: latest, provider: 'library', libraryFiles: [`${folder}/common.md@x`, `${folder}/${latest}.md@x`],
      };
      const merged = mergeBestPractices(index, text('common.md'), text(`${latest}.md`), meta);
      assert.deepEqual(checkKnowledgeFile(merged, 'best-practices', MAX_KB), []);
    });

    test(`TC-2103 ${folder}: the merge of common.md and each line keeps every rule of both files`, () => {
      const text = (name: string): string => readFileSync(join(PACK_ROOT, folder, name), 'utf8');
      const ids = (content: string): string[] => ruleHeadings(content).map((rule) => rule.id);
      const index = parseIndex(text('index.md'));
      assert.ok(index);
      for (const line of index.lines) {
        const meta = {
          type: 'repo-knowledge' as const, kind: 'best-practices' as const, repository: 'demo', created: '2026-10-29T00:00:00Z',
          updated: '2026-10-29T00:00:00Z', validated: '2026-10-29T00:00:00Z', sourceCommit: 'abc', inputsHash: 'def',
          technology: folder, technologyVersion: line, provider: 'library', libraryFiles: [`${folder}/common.md@x`, `${folder}/${line}.md@x`],
        };
        const merged = mergeBestPractices(index, text('common.md'), text(`${line}.md`), meta);
        assert.deepEqual(ids(merged).sort(), [...ids(text('common.md')), ...ids(text(`${line}.md`))].sort(), `line ${line}`);
      }
    });

    test(`TC-2103 ${folder}: every line of index.md is found by versionLine`, () => {
      const index = parseIndex(readFileSync(join(PACK_ROOT, folder, 'index.md'), 'utf8'));
      assert.ok(index);
      for (const line of index.lines) assert.deepEqual(versionLine(index, `${line}.0`), { line });
    });
  }

  test('TC-2103 the manifest has kind best-practices-pack and coreApi 1, and no code', () => {
    const manifest = JSON.parse(readFileSync(join(PACK_ROOT, 'package.json'), 'utf8')) as Record<string, unknown>;
    const parsed = ManifestSchema.parse(manifest.railhand);
    assert.equal(parsed.kind, 'best-practices-pack');
    assert.equal(parsed.coreApi, 1);
    assert.deepEqual(parsed.provides.adapters, []);
    assert.equal(manifest.license, 'Apache-2.0');
    const exportsField = manifest.exports as Record<string, unknown>;
    assert.equal(exportsField['./package.json'], './package.json');
    const files = manifest.files as string[];
    for (const { folder } of TECHNOLOGIES) assert.ok(files.includes(folder), `files lists ${folder}`);
    assert.deepEqual(Object.keys((manifest.dependencies ?? {})), []);
  });
});
