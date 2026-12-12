import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { mergeBestPractices, parseIndex, versionLine } from '../../src/knowledge/best-practices.ts';
import { checkKnowledgeFile } from '../../src/knowledge/checks.ts';
import type { KnowledgeMeta } from '../../src/knowledge/types.ts';
import { META } from './helpers.ts';

/** The real best-practices pack of the repository, read by file path (core-engine never imports a pack). */
const PACK = fileURLToPath(new URL('../../../packs/best-practices/', import.meta.url));

const technologies = readdirSync(PACK, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== 'dist' && entry.name !== 'src' && entry.name !== 'test' && entry.name !== 'docs' && entry.name !== 'node_modules').map((entry) => entry.name);

test('TC-516 every technology of the real pack merges to a knowledge file that passes the save checks', () => {
  assert.ok(technologies.length >= 8, technologies.join(','));
  for (const technology of technologies) {
    const index = parseIndex(readFileSync(join(PACK, technology, 'index.md'), 'utf8'));
    assert.ok(index, `${technology} index.md is valid`);
    const version = index.latest ?? index.lines.at(-1) ?? '';
    const found = versionLine(index, version);
    assert.equal(found.fallback, undefined, `${technology} has a file for ${version}`);
    const common = readFileSync(join(PACK, technology, 'common.md'), 'utf8');
    const line = readFileSync(join(PACK, technology, `${found.line}.md`), 'utf8');
    const meta: KnowledgeMeta = { ...META, kind: 'best-practices', technology, technologyVersion: version, provider: 'library', libraryFiles: [`${technology}/common.md@2026-10-01`, `${technology}/${found.line}.md@2026-10-01`] };
    const merged = mergeBestPractices(index, common, line, meta);
    assert.deepEqual(checkKnowledgeFile(merged, 'best-practices', 20 * 2), [], technology);
    assert.match(merged, /### [A-Z]/, `${technology} has rules`);
  }
});
