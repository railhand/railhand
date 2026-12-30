import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newestLine, parseIndex, versionLine } from '../../src/knowledge/best-practices.ts';
import { withMeta } from '../../src/knowledge/frontmatter.ts';
import { readProfile, setProfileCommands } from '../../src/knowledge/profile.ts';
import { cleanVersion, isVersionLike, versionProblems } from '../../src/knowledge/version.ts';
import { META } from './helpers.ts';

const INDEX = '---\ntechnology: javascript\nversionModel: major\nlines: ["20", "24", "22"]\nupdated: 2026-10-01\n---\n';

test('TC-529 a version is a number with dots, an optional v, x or a suffix, and an empty text means unknown', () => {
  for (const good of ['21', 'v22', '3.12', '4.1.3', '2.0.0-rc1', '3.5.x', '1.2.3+build.5', '', '  ']) {
    assert.equal(isVersionLike(good), true, `"${good}"`);
  }
  for (const bad of ['Node.js 24.12 or newer', 'latest', 'unknown', '24.12 or newer', '21 (README.md)', '>=24', 'v', '3..4', 'null']) {
    assert.equal(isVersionLike(bad), false, `"${bad}"`);
  }
});

test('TC-529 versionProblems names each technology whose version is a phrase and tells what to write', () => {
  const problems = versionProblems([
    { name: 'javascript', version: 'Node.js 24.12 or newer (README.md; package.json declares no engines field)' },
    { name: 'java', version: '21' },
    { name: 'kotlin', version: '' },
    { name: 'python', version: 'unknown' },
  ]);
  assert.equal(problems.length, 2);
  assert.match(problems[0] ?? '', /technology javascript/);
  assert.match(problems[0] ?? '', /Node\.js 24\.12 or newer/);
  assert.match(problems[0] ?? '', /only the version number/);
  assert.match(problems[0] ?? '', /empty text when the version is unknown/);
  assert.match(problems[0] ?? '', /body of the file/);
  assert.match(problems[1] ?? '', /technology python/);
  assert.deepEqual(versionProblems([{ name: 'java', version: '21' }]), []);
});

test('TC-529 a very long phrase is cut in the message', () => {
  const problems = versionProblems([{ name: 'java', version: `Java ${'very long text '.repeat(40)}` }]);
  assert.equal(problems.length, 1);
  assert.ok((problems[0] ?? '').length < 500);
});

test('TC-530 a phrase with a number gives the first number group and a real version stays as it is', () => {
  assert.equal(cleanVersion('Node.js 24.12 or newer (README.md; package.json declares no engines field)'), '24.12');
  assert.equal(cleanVersion('Java 21 (the README says 17)'), '21');
  assert.equal(cleanVersion('about 4.1.3.'), '4.1.3');
  for (const real of ['21', 'v22', '3.12', '4.1.3', '2.0.0-rc1', '3.5.x']) assert.equal(cleanVersion(real), real);
  assert.equal(cleanVersion('  4.1.3 '), '4.1.3');
});

test('TC-530 a phrase without a number and an empty text have no version', () => {
  assert.equal(cleanVersion('latest stable'), undefined);
  assert.equal(cleanVersion('unknown'), undefined);
  assert.equal(cleanVersion(''), undefined);
  assert.equal(cleanVersion('   '), undefined);
});

test('TC-530 the line of a cleaned phrase is the line of the number, and versionLine is unchanged for real versions', () => {
  const index = parseIndex(INDEX);
  assert.ok(index);
  const cleaned = cleanVersion('Node.js 24.12 or newer (README.md; package.json declares no engines field)');
  assert.ok(cleaned);
  assert.deepEqual(versionLine(index, cleaned), { line: '24' });
  assert.deepEqual(versionLine(index, '22.1.0'), { line: '22' });
  assert.deepEqual(versionLine(index, '23'), { line: '23', fallback: '22' });
});

test('TC-530 the newest line of the index is the highest number, not the last in the list', () => {
  const index = parseIndex(INDEX);
  assert.ok(index);
  assert.equal(newestLine(index), '24');
  const minor = parseIndex('---\ntechnology: spring-boot\nversionModel: minor\nlines: ["4.1", "4.10", "4.2"]\nupdated: 2026-10-01\n---\n');
  assert.ok(minor);
  assert.equal(newestLine(minor), '4.10');
  const none = parseIndex('---\ntechnology: x\nversionModel: minor\nlines: []\nupdated: 2026-10-01\n---\n');
  assert.ok(none);
  assert.equal(newestLine(none), undefined);
});

/** The parts of a profile that hold numbers with a dot: versions, env values and timeouts. */
function numbersOfProfile(text: string): unknown {
  const read = readProfile(text);
  assert.ok(read.ok, read.ok ? '' : read.reason);
  return { versions: read.profile.technologies.map((tech) => tech.version), env: read.profile.env, timeouts: read.profile.timeouts };
}

test('a version such as 3.10 stays 3.10 after a read and after a save, and timeouts stay numbers', () => {
  const text = '---\ntechnologies:\n  - { name: python, version: 3.10 }\n  - { name: go, version: 1.20 }\n  - { name: java, version: 21 }\n  - { name: spring-boot, version: 4.0 }\nenv:\n  PYTHON_VERSION: 3.10\ntimeouts:\n  fullCheck: 1.5\n  lint: 10\n---\n# Profile\n';
  const expected = { versions: ['3.10', '1.20', '21', '4.0'], env: { PYTHON_VERSION: '3.10' }, timeouts: { fullCheck: 1.5, lint: 10 } };
  assert.deepEqual(numbersOfProfile(text), expected);
  const changed = setProfileCommands(text, { fullCheck: 'pytest' });
  assert.ok(changed.ok);
  assert.deepEqual(numbersOfProfile(changed.text), expected);
  assert.deepEqual(numbersOfProfile(withMeta(text, { ...META, kind: 'profile' })), expected);
});

test('a version line of the library index such as 3.10 stays 3.10', () => {
  const index = parseIndex('---\ntechnology: python\nversionModel: minor\nlines: [3.9, 3.10]\nlatest: 3.10\n---\n');
  assert.deepEqual(index?.lines, ['3.9', '3.10']);
  assert.equal(index.latest, '3.10');
  assert.equal(newestLine(index), '3.10');
});
