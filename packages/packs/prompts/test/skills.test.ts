import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { FilePromptStore, syncSkills } from '@railhand/core-engine';
import type { SkillScan } from '@railhand/core-engine';
import { filesBelow, lineCount, PACK_ROOT, packSources, read, SKILL_NAMES } from './helpers.ts';

const SMELLS = [
  'Mysterious Name',
  'Duplicated Code',
  'Feature Envy',
  'Data Clumps',
  'Primitive Obsession',
  'Repeated Switches',
  'Shotgun Surgery',
  'Divergent Change',
  'Speculative Generality',
  'Message Chains',
  'Middle Man',
  'Refused Bequest',
];

/** Secret patterns for the test. A real `gitleaks` is a separate program that CI may not have (D-14). */
const SECRET_PATTERNS: readonly RegExp[] = [
  /AKIA[0-9A-Z]{16}/,
  /gh[pousr]_[A-Za-z0-9]{36,}/,
  /xox[abprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:api[_-]?key|secret|token|password)\b\s*[:=]\s*["'][A-Za-z0-9/+_-]{16,}["']/i,
];

const regexScan: SkillScan = async (dir) => {
  for (const file of filesBelow(dir)) {
    const text = await readFile(file, 'utf8');
    if (SECRET_PATTERNS.some((pattern) => pattern.test(text))) return { clean: false, message: `secret pattern in ${file}` };
  }
  return { clean: true };
};

const temp: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'railhand-prompts-'));
  temp.push(dir);
  return dir;
}
after(async () => {
  for (const dir of temp) await rm(dir, { recursive: true, force: true });
});

test('TC-2006 the pack has the six skills and each passes the skill checks of FR-605', async () => {
  const store = await FilePromptStore.load(packSources());
  assert.deepEqual(store.problems.filter((problem) => problem.kind === 'skill'), []);
  assert.deepEqual(store.skillNames(), [...SKILL_NAMES]);
  const workDir = await tempDir();
  const result = await syncSkills({ workDir, store, names: store.skillNames(), scan: regexScan });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.copied, [...SKILL_NAMES]);
  const second = await syncSkills({ workDir, store, names: store.skillNames(), scan: regexScan });
  assert.deepEqual(second.copied, []);
});

test('TC-2006 each SKILL.md has a "Use when" description and at most 500 lines', async () => {
  const store = await FilePromptStore.load(packSources());
  for (const name of SKILL_NAMES) {
    const skill = store.skill(name);
    assert.match(skill.description, /Use when /, `${name} description has no "Use when"`);
    assert.ok(lineCount(read(join(skill.dir, 'SKILL.md'))) <= 500);
  }
});

test('TC-2006 code-smells has the 12 smells, a severity, and the rule that the repository wins', () => {
  const text = read(join(PACK_ROOT, 'skills', 'code-smells', 'SKILL.md'));
  for (const smell of SMELLS) assert.ok(text.includes(smell), `smell ${smell} is missing`);
  assert.equal(text.match(/^### /gm)?.length, 12, 'one heading per smell');
  assert.match(text, /MEDIUM/);
  assert.match(text, /LOW/);
  assert.match(text, /A rule of the repository wins over a smell\./);
  assert.ok(!text.includes('CRITICAL') && !text.includes('HIGH'), 'a smell is never CRITICAL or HIGH');
});

test('TC-2006 the secret scan finds a planted token and the pack files have none', async () => {
  const dir = await tempDir();
  await mkdir(join(dir, 'skill'));
  const fakeKey = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  await writeFile(join(dir, 'skill', 'SKILL.md'), `key = "${fakeKey}"\n`);
  assert.equal((await regexScan(join(dir, 'skill'))).clean, false);
  assert.equal((await regexScan(join(PACK_ROOT, 'skills'))).clean, true);
  assert.equal((await regexScan(join(PACK_ROOT, 'prompts'))).clean, true);
});

test('TC-2006 vertical-slices gives the same dependsOn rule as the spec prompts', () => {
  const text = read(join(PACK_ROOT, 'skills', 'vertical-slices', 'SKILL.md'));
  assert.ok(text.includes('Write `dependsOn` only when a part needs the code of another part, and name that file or function.'));
  assert.ok(text.includes('Two parts that only change the same file get no dependency, because the orchestrator orders them itself.'));
  assert.ok(!text.includes('get a dependency too'));
});

test('TC-2006 ears-criteria names every default vague word of Gate 1', () => {
  const text = read(join(PACK_ROOT, 'skills', 'ears-criteria', 'SKILL.md'));
  assert.ok(text.includes('Do not write words such as fast, robust, as needed, etc., user-friendly, appropriate or scalable.'));
});
