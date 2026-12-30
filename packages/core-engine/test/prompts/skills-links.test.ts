import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, readdir, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directoryLinkType, tempDir } from '@railhand/core-testkit';
import { copyRunSkills } from '../../src/prompts/run-skills.ts';
import { syncSkills } from '../../src/prompts/skills.ts';
import { FilePromptStore } from '../../src/prompts/store.ts';
import type { SkillScan } from '../../src/prompts/skills.ts';
import { basePackFiles, makeStore, skillFile } from './helpers.ts';

const clean: SkillScan = () => Promise.resolve({ clean: true });
const windows = process.platform === 'win32';

test('a skill folder with a symbolic link is refused at start and is not copied', { skip: windows }, async (t) => {
  const { store, root } = await makeStore(t);
  const secret = join(await tempDir(t), 'secret.txt');
  await writeFile(secret, 'TOKEN');
  await symlink(secret, join(root, 'pack', 'skills', 'code-smells', 'notes.txt'));
  const workDir = await tempDir(t);
  const result = await syncSkills({ workDir, store, names: ['code-smells'], scan: clean });
  assert.equal(result.errors.length, 1, JSON.stringify(result));
  assert.deepEqual(result.errors.map((entry) => entry.code), ['skill-invalid']);
  const message = result.errors.map((entry) => entry.message).join('\n');
  assert.match(message, /code-smells/);
  assert.match(message, /symbolic link .*notes\.txt/);
  assert.deepEqual(result.copied, []);
  assert.equal(await stat(join(workDir, 'skills', 'code-smells')).catch(() => undefined), undefined);
});

test('a link in a skill folder is not copied into a run directory', { skip: windows }, async (t) => {
  const { store, root } = await makeStore(t, basePackFiles());
  const secret = join(await tempDir(t), 'secret.txt');
  await writeFile(secret, 'TOKEN');
  await symlink(secret, join(root, 'pack', 'skills', 'code-smells', 'notes.txt'));
  const runDir = await tempDir(t);
  await copyRunSkills({ workDir: await tempDir(t), store, names: ['code-smells'], runDir, toolProfile: 'read-only', skillsCapability: false });
  const copied = await readdir(join(runDir, 'skills', 'code-smells'));
  assert.deepEqual(copied, ['SKILL.md']);
});

test('a skill folder that is a link is scanned and copied as a real folder', async (t) => {
  const overrides = await tempDir(t);
  const target = join(await tempDir(t), 'my-dotfiles-skill');
  await mkdir(target);
  await writeFile(join(target, 'SKILL.md'), skillFile('linked'));
  await symlink(target, join(overrides, 'linked'), directoryLinkType());
  const store = await FilePromptStore.load({
    ids: (kind) => (kind === 'skill' ? ['linked'] : []),
    lookup: (kind, id) => ({ kind, id, file: join(overrides, 'linked', 'SKILL.md'), origin: 'override' }),
    duplicates: () => [],
    packOf: () => ({ name: 'override', version: '0.0.0' }),
  });
  const workDir = await tempDir(t);
  const scanned: string[] = [];
  const result = await syncSkills({ workDir, store, names: ['linked'], scan: (dir) => (scanned.push(dir), Promise.resolve({ clean: true })) });
  assert.deepEqual(result.errors, []);
  // `gitleaks dir` does not follow a link, so it gets the real folder.
  assert.deepEqual(scanned, [await realpath(target)]);
  assert.equal((await lstat(join(workDir, 'skills', 'linked'))).isDirectory(), true);
  const again = await syncSkills({ workDir, store, names: ['linked'], scan: () => Promise.resolve({ clean: true }) });
  assert.deepEqual(again.unchanged, ['linked']);
  const runDir = await tempDir(t);
  await copyRunSkills({ workDir: await tempDir(t), store, names: ['linked'], runDir, toolProfile: 'read-only', skillsCapability: false });
  assert.deepEqual(await readdir(join(runDir, 'skills', 'linked')), ['SKILL.md']);
});
