import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AnalyzeCall } from '../../src/knowledge/types.ts';
import { readProfile } from '../../src/knowledge/profile.ts';
import { knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';

const PHRASE = 'Node.js 24.12 or newer (README.md; package.json declares no engines field)';

function profileWith(version: unknown): string {
  return profileText({}, { technologies: [{ name: 'javascript', version }] });
}

async function problemsOf(t: Parameters<typeof makeRig>[0], profile: string): Promise<readonly string[]> {
  const rig = await makeRig(t);
  let answer: readonly string[] = [];
  rig.units.analyzeQueue = [
    (call) => {
      const check = (call as AnalyzeCall).checkResult;
      assert.ok(check, 'the call has a result check');
      const result = knowledge({ profile });
      answer = check(result);
      return { ok: true, result: knowledge() };
    },
  ];
  await rig.service.prepare(REPO, STORY);
  return answer;
}

test('TC-529 a phrase in technologies[].version is a problem of the analysis with the text of the fix', async (t) => {
  const problems = await problemsOf(t, profileWith(PHRASE));
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? '', /^profile: The version of the technology javascript is "Node\.js 24\.12 or newer/);
  assert.match(problems[0] ?? '', /Write only the version number/);
  assert.match(problems[0] ?? '', /empty text when the version is unknown/);
  assert.match(problems[0] ?? '', /Put the source of the version in the body/);
});

test('TC-529 a clean profile passes: a number, a v number, a suffix, x, an empty text and a missing value', async (t) => {
  for (const version of [21, 'v22', 3.12, '4.1.3', '2.0.0-rc1', '3.5.x', '', null]) {
    assert.deepEqual(await problemsOf(t, profileWith(version)), [], String(version));
  }
});

test('TC-529 the empty value of a version in YAML is an empty text and not the word null', () => {
  const read = readProfile('---\ntechnologies:\n  - name: java\n    version:\n  - name: kotlin\n    version: 2.2.20\n---\n# Profile\n');
  assert.ok(read.ok);
  assert.deepEqual(read.profile.technologies, [{ name: 'java', version: '' }, { name: 'kotlin', version: '2.2.20' }]);
});

test('TC-529 the problem of a version does not stop the save when the repair did not help (the guard of AC-509.6 handles it)', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileWith(PHRASE) }) }];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'needs-approval');
  assert.equal(rig.units.count('analyze'), 1);
});
