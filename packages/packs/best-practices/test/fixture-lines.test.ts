import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { parseIndex, versionLine } from '@railhand/core-engine';
import { PACK_ROOT } from './helpers.ts';

const FIXTURES = join(PACK_ROOT, '..', '..', '..', 'fixtures');

interface Technology {
  name: string;
  version: string;
}

type FixtureTechnologies = Record<string, { technologies: Technology[] }>;

function declared(): FixtureTechnologies {
  return JSON.parse(readFileSync(join(FIXTURES, 'technologies.json'), 'utf8')) as FixtureTechnologies;
}

function repoFile(repo: string, file: string): string {
  return readFileSync(join(FIXTURES, 'repos', repo, file), 'utf8');
}

/** The first group of a pattern in a text, or a failed assertion. */
function pick(text: string, pattern: RegExp): string {
  const found = pattern.exec(text)?.[1];
  assert.ok(found, `pattern ${String(pattern)} found`);
  return found;
}

describe('TC-2102 the pack keeps the version lines of the JVM fixtures (AC-2101.3)', () => {
  test('TC-2102 fixtures/technologies.json matches the build files of the two fixtures', () => {
    const pom = repoFile('kotlin-maven', 'pom.xml');
    const parent = pick(pom, /<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>([^<]+)<\/version>/);
    const found = declared();
    const expected: Technology[] = [
      { name: 'kotlin', version: pick(pom, /<kotlin\.version>([^<]+)<\/kotlin\.version>/) },
      { name: 'spring-boot', version: parent },
      { name: 'java', version: pick(pom, /<java\.version>([^<]+)<\/java\.version>/) },
    ];
    assert.deepEqual(found['kotlin-maven']?.technologies, expected);
    const gradle = repoFile('java-gradle', 'build.gradle.kts');
    assert.deepEqual(found['java-gradle']?.technologies, [{ name: 'java', version: pick(gradle, /options\.release = (\d+)/) }]);
  });

  for (const [repo, { technologies }] of Object.entries(declared())) {
    for (const { name, version } of technologies) {
      test(`TC-2102 ${repo}: ${name} ${version} has its own version line in the pack`, () => {
        const index = parseIndex(readFileSync(join(PACK_ROOT, name, 'index.md'), 'utf8'));
        assert.ok(index, `${name}/index.md is valid`);
        const found = versionLine(index, version);
        assert.equal(found.fallback, undefined, `no fallback for ${version}`);
        assert.ok(index.lines.includes(found.line), `${name} lists line ${found.line}`);
        assert.ok(existsSync(join(PACK_ROOT, name, `${found.line}.md`)), `${name}/${found.line}.md exists`);
        assert.ok(existsSync(join(PACK_ROOT, name, 'common.md')), `${name}/common.md exists`);
      });
    }
  }
});
