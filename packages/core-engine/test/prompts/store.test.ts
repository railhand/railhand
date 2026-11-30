import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { describePromptStoreContract, tempDir } from '@railhand/core-testkit';
import { REVIEW_PAIRS, resolveRole, runSkillNames } from '../../src/prompts/roles.ts';
import { sha256Text, splitFrontMatter } from '../../src/prompts/front-matter.ts';
import { MAX_SKILL_LINES, hashDirectory } from '../../src/prompts/files.ts';
import { copyRunSkills } from '../../src/prompts/run-skills.ts';
import { basePackFiles, makeStore, promptFile, roleFile, skillFile } from './helpers.ts';

describe('PromptStore contract', async () => {
  const kit = await makeStore(undefined);
  describePromptStoreContract('FilePromptStore', () => Promise.resolve(kit.store), { promptId: 'write-spec', roleId: 'architect', skillName: 'code-smells' });
});

test('TC-606 get returns the prompt with pack, version and SHA-256, and an unknown ID is an OrchError', async (t) => {
  const { store } = await makeStore(t);
  const prompt = store.get('write-spec');
  assert.equal(prompt.id, 'write-spec');
  assert.equal(prompt.pack, '@test/prompts');
  assert.equal(prompt.packVersion, '2.5.0');
  assert.equal(prompt.outputSchema, 'spec');
  assert.deepEqual(prompt.variables, ['issueKey']);
  assert.match(prompt.body, /Write the spec for \{\{issueKey\}\}\./);
  assert.equal(prompt.sha256, sha256Text(promptFile('write-spec', { variables: ['issueKey'], body: 'Write the spec for {{issueKey}}.' })));
  assert.deepEqual(store.promptIds(), ['implement-part', 'review-code-spec', 'review-spec', 'write-spec']);
  assert.throws(() => store.get('nope'), { name: 'OrchError', kind: 'permanent' });
});

test('TC-606 the prompt is found in a group folder by the file name, and an ID that is not the file name is an error', async (t) => {
  const files = { ...basePackFiles(), 'prompts/plan/fix-plan.md': promptFile('fix-plan'), 'prompts/misc/other-name.md': promptFile('wrong-id') };
  const { store } = await makeStore(t, files);
  assert.equal(store.get('fix-plan').id, 'fix-plan');
  assert.match(store.problems[0]?.errors[0] ?? '', /the id "wrong-id" is not the file name "other-name"/);
});

test('TC-611 resolveRole lets the config win for the model and add skills without repeats', () => {
  const role = { id: 'r', title: 't', description: 'd', skills: ['a', 'b'], model: 'file-model', charter: 'c' };
  assert.deepEqual(resolveRole(role, { model: 'cfg-model', skills: ['b', 'c'] }), { ...role, model: 'cfg-model', skills: ['a', 'b', 'c'] });
  assert.equal(resolveRole(role, { model: '' }).model, 'file-model');
  assert.deepEqual(resolveRole(role, undefined), role);
  assert.deepEqual(runSkillNames(role, ['c', 'a']), ['a', 'b', 'c']);
});

test('TC-612 the fixed review pairs are the four of the spec', () => {
  assert.deepEqual(REVIEW_PAIRS, [
    ['write-spec', 'review-spec'],
    ['write-plan', 'review-plan'],
    ['implement-part', 'review-code-spec'],
    ['implement-part', 'review-code-standards'],
  ]);
});

test('TC-604 front matter: a text without it is all body, a bad block is reported, a BOM is ignored', () => {
  assert.deepEqual(splitFrontMatter('just text'), { data: undefined, body: 'just text' });
  assert.deepEqual(splitFrontMatter('﻿---\na: 1\n---\nbody\n'), { data: { a: 1 }, body: 'body\n' });
  assert.match(splitFrontMatter('---\na: [\n---\nbody').error ?? '', /not valid YAML/);
});

test('TC-614 a role file needs a title, and role and skill hashes cover the whole folder', async (t) => {
  const files = { ...basePackFiles(), 'roles/untitled.md': '---\nid: untitled\ndescription: d\n---\nx\n', 'skills/code-smells/references/more.md': 'more' };
  const { store } = await makeStore(t, files);
  assert.match(store.problems.find((problem) => problem.id === 'untitled')?.errors.join() ?? '', /title/);
  const before = store.skill('code-smells');
  const root = await tempDir(t);
  const { store: other } = await makeStore(t, { ...basePackFiles(), 'skills/code-smells/references/more.md': 'changed' });
  assert.notEqual(other.skill('code-smells').sha256, before.sha256);
  assert.match(await hashDirectory(root), /^[0-9a-f]{64}$/);
  assert.equal(MAX_SKILL_LINES, 500);
  assert.equal(before.hasScripts, false);
});

test('TC-615 copyRunSkills copies a skill into the run folder and refuses an unknown skill', async (t) => {
  const { store } = await makeStore(t);
  const runDir = await tempDir(t);
  const skills = await copyRunSkills({ workDir: await tempDir(t), runDir, names: ['code-smells'], store, skillsCapability: { dir: 'tools/skills' }, toolProfile: 'read-only' });
  const [copied] = skills;
  assert.ok(copied);
  assert.equal(copied.file, join(runDir, 'tools', 'skills', 'code-smells', 'SKILL.md'));
  assert.ok((await stat(copied.file)).isFile());
  await assert.rejects(copyRunSkills({ workDir: runDir, runDir, names: ['ghost'], store, skillsCapability: false, toolProfile: 'read-only' }), /skill "ghost" does not exist/);
  assert.equal(skillFile('x').split('\n').length > 3, true);
  assert.equal(roleFile('x').includes('title'), true);
});
