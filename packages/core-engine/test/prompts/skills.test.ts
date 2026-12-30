import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { gitleaksScan, skillsJsonPath, syncSkills } from '../../src/prompts/skills.ts';
import type { SkillScan } from '../../src/prompts/skills.ts';
import { snapshotEnv } from '../../src/runs/sandbox.ts';
import { FilePromptStore } from '../../src/prompts/store.ts';
import { basePackFiles, makeStore, skillFile } from './helpers.ts';

const clean: SkillScan = () => Promise.resolve({ clean: true });

function counting(): { scan: SkillScan; dirs: string[] } {
  const dirs: string[] = [];
  return { dirs, scan: (dir) => (dirs.push(dir), Promise.resolve({ clean: true })) };
}

test('TC-614 a skill with a name that is not its folder name and a skill with 501 lines give two errors', async (t) => {
  const files = {
    ...basePackFiles(),
    'skills/y/SKILL.md': skillFile('x'),
    'skills/long/SKILL.md': skillFile('long', { lines: 501 }),
    'skills/short/SKILL.md': skillFile('short', { lines: 500 }),
  };
  const { store } = await makeStore(t, files);
  const workDir = await tempDir(t);
  const result = await syncSkills({ workDir, store, names: ['x', 'y', 'long', 'short', 'code-smells'], scan: clean });
  assert.equal(result.errors.length, 2, JSON.stringify(result.errors));
  const text = result.errors.map((entry) => entry.message).join('\n');
  assert.match(text, /skill y .*the name "x" is not the folder name "y"/);
  assert.match(text, /skill long .*501 lines, at most 500/);
  assert.deepEqual(result.copied, ['code-smells', 'short']);
  const stats = await stat(join(workDir, 'skills', 'long')).catch(() => undefined);
  assert.equal(stats, undefined);
});

test('TC-614 a skill without a description is an error', async (t) => {
  const { store } = await makeStore(t, { ...basePackFiles(), 'skills/plain/SKILL.md': '---\nname: plain\n---\nbody\n' });
  const result = await syncSkills({ workDir: await tempDir(t), store, names: ['plain'], scan: clean });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0]?.message ?? '', /skill plain/);
});

test('TC-614 a valid skill is copied once and the second start copies nothing', async (t) => {
  const { store } = await makeStore(t);
  const workDir = await tempDir(t);
  const first = counting();
  const one = await syncSkills({ workDir, store, names: ['code-smells'], scan: first.scan });
  assert.deepEqual([one.errors, one.copied, one.unchanged], [[], ['code-smells'], []]);
  assert.equal(first.dirs.length, 1);
  const json = JSON.parse(await readFile(skillsJsonPath(workDir), 'utf8')) as { schemaVersion: number; skills: Record<string, { source: string; version: string; sha256: string }> };
  assert.equal(json.schemaVersion, 1);
  const entry = json.skills['code-smells'];
  assert.ok(entry);
  assert.deepEqual([entry.source, entry.version], ['@test/prompts', '2.5.0']);
  assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  const second = counting();
  const two = await syncSkills({ workDir, store, names: ['code-smells'], scan: second.scan });
  assert.deepEqual([two.errors, two.copied, two.unchanged], [[], [], ['code-smells']]);
  assert.equal(second.dirs.length, 0);
  assert.match(await readFile(join(workDir, 'skills', 'code-smells', 'SKILL.md'), 'utf8'), /Skill text/);
});

test('TC-614 a changed skill is copied again, and a changed copy is repaired', async (t) => {
  const { store } = await makeStore(t);
  const workDir = await tempDir(t);
  await syncSkills({ workDir, store, names: ['code-smells'], scan: clean });
  await writeFile(join(workDir, 'skills', 'code-smells', 'SKILL.md'), 'tampered');
  const repaired = await syncSkills({ workDir, store, names: ['code-smells'], scan: clean });
  assert.deepEqual(repaired.copied, ['code-smells']);
  assert.match(await readFile(join(workDir, 'skills', 'code-smells', 'SKILL.md'), 'utf8'), /Skill text/);
  const { store: changed } = await makeStore(t, { ...basePackFiles(), 'skills/code-smells/SKILL.md': skillFile('code-smells', { description: 'Use when the text changed' }) });
  const again = await syncSkills({ workDir, store: changed, names: ['code-smells'], scan: clean });
  assert.deepEqual(again.copied, ['code-smells']);
  assert.match(await readFile(join(workDir, 'skills', 'code-smells', 'SKILL.md'), 'utf8'), /the text changed/);
});

test('TC-614 a skill that fails the secret scan is an error and is not copied', async (t) => {
  const { store } = await makeStore(t);
  const workDir = await tempDir(t);
  const result = await syncSkills({ workDir, store, names: ['code-smells'], scan: () => Promise.resolve({ clean: false, message: 'gitleaks found a secret' }) });
  const [secret] = result.errors;
  assert.ok(secret);
  assert.equal(secret.code, 'skill-secret');
  assert.match(secret.message, /code-smells .*secret scan: gitleaks found a secret/);
  assert.deepEqual(result.copied, []);
  assert.equal(await stat(join(workDir, 'skills', 'code-smells')).catch(() => undefined), undefined);
});

test('TC-614 a skill name that leaves the skills folder is an error and nothing in the work folder is deleted', async (t) => {
  // The manifest check refuses such a name. This store stands for any other way a name could reach the copy.
  const pack = await tempDir(t);
  await writeFile(join(pack, 'SKILL.md'), skillFile(basename(pack)));
  const store = await FilePromptStore.load({
    ids: (kind) => (kind === 'skill' ? ['..'] : []),
    lookup: (kind, id) => ({ kind, id, file: join(pack, 'SKILL.md'), origin: 'pack' }),
    duplicates: () => [],
    packOf: () => ({ name: '@test/prompts', version: '1.0.0' }),
  });
  const workDir = await tempDir(t);
  await writeFile(join(workDir, 'marker.txt'), 'keep me');
  const result = await syncSkills({ workDir, store, names: ['..'], scan: clean });
  assert.deepEqual(result.errors.map((entry) => entry.code), ['skill-invalid']);
  assert.deepEqual(result.copied, []);
  assert.equal(await readFile(join(workDir, 'marker.txt'), 'utf8'), 'keep me');
});

async function fakeGitleaks(t: Parameters<typeof tempDir>[0], exitCode: number): Promise<Record<string, string>> {
  const bin = await tempDir(t);
  const file = join(bin, 'gitleaks');
  await mkdir(bin, { recursive: true });
  await writeFile(file, `#!/bin/sh\nif [ "$1" != "dir" ]; then exit 9; fi\necho "args: $*" >&2\nexit ${String(exitCode)}\n`);
  await chmod(file, 0o755);
  return { ...snapshotEnv(process.env), PATH: `${bin}:${process.env.PATH ?? ''}` };
}

test('TC-614 gitleaksScan maps exit 0 to clean, exit 3 to a finding, and another code to a failed scan', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await tempDir(t);
  assert.deepEqual(await gitleaksScan(await fakeGitleaks(t, 0))(dir), { clean: true });
  assert.deepEqual(await gitleaksScan(await fakeGitleaks(t, 3))(dir), { clean: false, message: 'gitleaks found a secret' });
  const broken = await gitleaksScan(await fakeGitleaks(t, 2))(dir);
  assert.equal(broken.clean, false);
  assert.match(broken.message ?? '', /exit code 2: args: dir .* --exit-code 3 --report-format json --report-path .* --no-banner/);
});

test('TC-614 gitleaksScan reports a missing gitleaks program', async (t) => {
  const result = await gitleaksScan({ PATH: '/nonexistent-folder-x' }, 'gitleaks-not-installed')(await tempDir(t));
  assert.equal(result.clean, false);
  assert.match(result.message ?? '', /Cannot start gitleaks-not-installed/);
});
