import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalHash, checkProfileCommands, expandModule, parseCommand, readProfile, setProfileCommands } from '../../src/knowledge/profile.ts';
import { renderDocument } from '../../src/knowledge/frontmatter.ts';

const BASE = { name: 'demo', technologies: [], tools: [], env: {}, commands: {} };

test('TC-523 a command with a shell operator or a leading NAME=value fails and a list passes', () => {
  const profile = readProfile(renderDocument({ commands: { fullCheck: 'mvn verify && rm -rf x', fastTest: 'FOO=1 mvn test', lint: ['mvn', '-pl', '{module}', 'test'], format: '' } }, '# P\n'));
  assert.ok(profile.ok);
  const problems = checkProfileCommands(profile.profile);
  assert.deepEqual(problems.map((problem) => problem.name).sort(), ['fastTest', 'fullCheck']);
  assert.match(problems.find((problem) => problem.name === 'fullCheck')?.reason ?? '', /&&/);
  assert.match(problems.find((problem) => problem.name === 'fastTest')?.reason ?? '', /FOO=1/);
});

test('TC-523 every forbidden operator is found', () => {
  for (const bad of ['a || b', 'a | b', 'a ; b', 'a > f', 'a < f', 'a `b`', 'a $(b)']) {
    const result = parseCommand(bad);
    assert.equal(result.ok, false, bad);
  }
  assert.equal(parseCommand(['bash', '-c', 'a && b']).ok, false);
});

test('TC-523 a string is split at spaces and double quotes group words', () => {
  assert.deepEqual(parseCommand('mvn -pl {module} -am "test run" x'), { ok: true, argv: ['mvn', '-pl', '{module}', '-am', 'test run', 'x'] });
  assert.equal(parseCommand('mvn "open').ok, false);
  assert.equal(parseCommand('   ').ok, false);
  assert.equal(parseCommand('mvn {other}').ok, false);
});

test('TC-523 expandModule replaces the placeholder', () => {
  assert.deepEqual(expandModule(['mvn', '-pl', '{module}'], 'api'), ['mvn', '-pl', 'api']);
});

test('TC-524 the approval hash depends on commands, env and tools only', () => {
  const one = { ...BASE, commands: { fullCheck: 'mvn verify', lint: '' }, env: { JAVA_HOME: '' }, tools: [{ name: 'java', command: ['java', '-version'], expect: '21' }] };
  const same = { ...one, technologies: [{ name: 'kotlin', version: '2' }], commands: { lint: '', fullCheck: 'mvn verify' } };
  assert.equal(approvalHash(one), approvalHash(same));
  assert.notEqual(approvalHash(one), approvalHash({ ...one, commands: { fullCheck: 'mvn -B verify', lint: '' } }));
  assert.notEqual(approvalHash(one), approvalHash({ ...one, env: { JAVA_HOME: '/x' } }));
});

test('TC-525 setProfileCommands changes only the named commands in the front matter', () => {
  const text = renderDocument({ kind: 'profile', commands: { fullCheck: 'mvn verify', lint: '' } }, '# P\n');
  const result = setProfileCommands(text, { fullCheck: 'mvn -B verify' });
  assert.ok(result.ok);
  assert.match(result.text, /fullCheck: mvn -B verify/);
  assert.match(result.text, /kind: profile/);
  assert.equal(setProfileCommands(text, { unknown: 'x' }).ok, false);
});

test('TC-506 readProfile refuses text without front matter and reads tools in both forms', () => {
  assert.equal(readProfile('no front matter').ok, false);
  const profile = readProfile(renderDocument({ tools: [{ name: 'java', command: 'java -version', expect: 'x' }], verified: true, autonomy: 'full' }, 'b'));
  assert.ok(profile.ok);
  assert.equal(profile.profile.verified, true);
  assert.equal(profile.profile.tools[0]?.name, 'java');
  assert.equal(readProfile(renderDocument({ commands: { fullCheck: 5 } }, 'b')).ok, false);
});
