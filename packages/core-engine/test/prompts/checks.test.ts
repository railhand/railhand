import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputSchemas } from '@railhand/core-api';
import { checkPrompts, CORE_PROMPT_IDS } from '../../src/prompts/checks.ts';
import type { PromptNeeds } from '../../src/prompts/checks.ts';
import { basePackFiles, makeStore, PACK, promptFile, roleFile, skillFile } from './helpers.ts';

const NEEDS: PromptNeeds = { promptIds: [], coreApi: 1 };
const texts = (errors: { message: string }[]): string => errors.map((entry) => entry.message).join('\n');

test('TC-606 two prompt files with the same ID in different folders give an error that names both paths', async (t) => {
  const files = { ...basePackFiles(), 'prompts/other/write-spec.md': promptFile('write-spec', { variables: ['issueKey'], body: 'Other {{issueKey}}.' }) };
  const { store, root } = await makeStore(t, files);
  const errors = checkPrompts(store, NEEDS, outputSchemas);
  const duplicate = errors.find((entry) => entry.code === 'prompt-duplicate');
  assert.ok(duplicate, texts(errors));
  assert.match(duplicate.message, /write-spec/);
  assert.ok(duplicate.message.includes(join(root, 'pack', 'prompts', 'other', 'write-spec.md')));
  assert.ok(duplicate.message.includes(join(root, 'pack', 'prompts', 'spec', 'write-spec.md')));
});

test('TC-606 the same ID in the pack and the override folder is not a duplicate, the override wins', async (t) => {
  const { store, overrideDir } = await makeStore(t, basePackFiles(), { prompts: { 'write-spec.md': promptFile('write-spec', { variables: ['issueKey'], body: 'Mine {{issueKey}}.' }) } });
  assert.deepEqual(checkPrompts(store, NEEDS, outputSchemas), []);
  assert.equal(store.get('write-spec').body.trim(), 'Mine {{issueKey}}.');
  assert.equal(store.fileOf('prompt', 'write-spec'), join(overrideDir, 'write-spec.md'));
});

test('TC-607 a prompt that uses a variable that is not in its list gives an error with the variable and the prompt', async (t) => {
  const files = { ...basePackFiles(), 'prompts/spec/write-spec.md': promptFile('write-spec', { variables: ['issueKey'], body: 'Use {{issueKey}} and {{foo}}.' }) };
  const { store } = await makeStore(t, files);
  const errors = checkPrompts(store, NEEDS, outputSchemas);
  assert.equal(errors.length, 1, texts(errors));
  assert.match(errors[0]?.message ?? '', /prompt write-spec .*\{\{foo\}\}.*not in its variables list/);
});

test('TC-607 a listed variable that the code does not provide gives an error', async (t) => {
  const files = { ...basePackFiles(), 'prompts/spec/write-spec.md': promptFile('write-spec', { variables: ['issueKey', 'weather'], body: 'Use {{issueKey}}.' }) };
  const { store } = await makeStore(t, files);
  assert.match(texts(checkPrompts(store, NEEDS, outputSchemas)), /variable weather, which the code does not provide/);
});

test('TC-608 a pack with another coreApi major is an error', async (t) => {
  const { store } = await makeStore(t);
  const errors = checkPrompts(store, { ...NEEDS, packs: [{ name: '@test/prompts', coreApi: 2 }] }, outputSchemas);
  assert.match(texts(errors), /@test\/prompts needs coreApi 2, but this core has 1/);
  assert.deepEqual(checkPrompts(store, { ...NEEDS, packs: [{ name: '@test/prompts', coreApi: 1 }] }, outputSchemas), []);
});

test('TC-608 a needed prompt that is missing, an unknown output schema and an unknown role are errors', async (t) => {
  const files = {
    ...basePackFiles(),
    'prompts/spec/write-spec.md': promptFile('write-spec', { variables: ['issueKey'], schema: 'no-such-schema', body: '{{issueKey}}' }),
    'prompts/spec/fix-spec.md': promptFile('fix-spec', { role: 'wizard' }),
  };
  const { store } = await makeStore(t, files);
  const text = texts(checkPrompts(store, { ...NEEDS, promptIds: ['write-spec', 'write-plan'] }, outputSchemas));
  assert.match(text, /The prompt write-plan is needed, but no pack or plugin gives it/);
  assert.match(text, /write-spec .*unknown output schema no-such-schema/);
  assert.match(text, /fix-spec .*unknown role wizard/);
});

test('TC-612 an override that gives review-spec the role of write-spec is an error that names the pair', async (t) => {
  const { store } = await makeStore(t, basePackFiles(), { prompts: { 'review-spec.md': promptFile('review-spec', { role: 'architect', schema: 'findings', variables: ['spec'], body: '{{spec}}' }) } });
  const errors = checkPrompts(store, NEEDS, outputSchemas);
  const [pair, ...others] = errors;
  assert.ok(pair, texts(errors));
  assert.equal(others.length, 0, texts(errors));
  assert.equal(pair.code, 'role-pair');
  assert.match(pair.message, /write-spec and review-spec have the same role \(architect\)/);
});

test('TC-612 the pairs implement-part with both code reviews are checked, and a developer review check is refused', async (t) => {
  const files = { ...basePackFiles(), 'prompts/review/review-code-spec.md': promptFile('review-code-spec', { role: 'developer', schema: 'findings', variables: ['diff'], body: '{{diff}}' }) };
  const { store } = await makeStore(t, files);
  const errors = checkPrompts(store, { ...NEEDS, reviewChecks: [{ id: 'sec', prompt: 'review-code-spec', role: 'developer', packageName: PACK }, { id: 'ok', prompt: 'review-spec', role: 'quality-engineer', packageName: PACK }] }, outputSchemas);
  assert.ok(errors.some((entry) => entry.code === 'role-pair' && entry.message.includes('implement-part and review-code-spec')));
  assert.ok(errors.some((entry) => entry.code === 'review-check-role' && entry.message.includes('review check sec')));
  assert.equal(errors.filter((entry) => entry.code === 'review-check-role').length, 1);
});

test('TC-613 a role file with the extra key tools is refused with "unknown key tools"', async (t) => {
  const files = { ...basePackFiles(), 'roles/developer.md': roleFile('developer', { skills: ['code-smells'], extra: 'tools: [web]' }) };
  const { store } = await makeStore(t, files);
  const errors = checkPrompts(store, NEEDS, outputSchemas);
  assert.match(texts(errors), /role developer .*unknown key tools/);
  assert.throws(() => store.role('developer'), /unknown key tools/);
});

test('TC-613 a role file without the key loads, and its prompts need no other profile data', async (t) => {
  const { store } = await makeStore(t);
  assert.deepEqual(checkPrompts(store, NEEDS, outputSchemas), []);
  assert.equal(store.role('developer').skills[0], 'code-smells');
  assert.equal(store.role('developer').model, '');
});

test('TC-608 a skill that is named but does not exist, a bad role id and a config role that does not exist are errors', async (t) => {
  const files = { ...basePackFiles(), 'roles/architect.md': roleFile('architekt'), 'prompts/spec/fix-spec.md': promptFile('fix-spec', { skills: ['ghost'] }) };
  const { store } = await makeStore(t, files);
  const text = texts(checkPrompts(store, { ...NEEDS, roles: { nobody: { model: 'x' }, developer: { skills: ['phantom'] } } }, outputSchemas));
  assert.match(text, /role architect .*the id "architekt" is not the file name "architect"/);
  assert.match(text, /fix-spec .*skill ghost/);
  assert.match(text, /roles\.nobody names a role that does not exist/);
  assert.match(text, /roles\.developer\.skills names the skill phantom/);
});

test('TC-608 the prompt repair-result may have the role inherit', async (t) => {
  const files = { ...basePackFiles(), 'prompts/common/repair-result.md': promptFile('repair-result', { role: 'inherit', schema: 'agent-result', variables: ['result', 'validationErrors'], body: '{{result}} {{validationErrors}}' }) };
  const { store } = await makeStore(t, files);
  assert.deepEqual(checkPrompts(store, NEEDS, outputSchemas), []);
});

test('TC-608 the list of core prompts has 21 distinct IDs', () => {
  assert.equal(new Set(CORE_PROMPT_IDS).size, 21);
});

test('TC-608 a prompt file with bad front matter is an error that names the file', async (t) => {
  const files = { ...basePackFiles(), 'prompts/spec/fix-spec.md': '---\nid: fix-spec\nversion: one\n---\nbody\n', 'prompts/spec/fix-plan.md': '---\nid: [\n---\nbody\n' };
  const { store, root } = await makeStore(t, files);
  const text = texts(checkPrompts(store, NEEDS, outputSchemas));
  assert.ok(text.includes(join(root, 'pack', 'prompts', 'spec', 'fix-spec.md')));
  assert.match(text, /fix-spec .*version/);
  assert.match(text, /fix-plan .*not valid YAML/);
  assert.throws(() => store.get('fix-spec'), /fix-spec" is not valid/);
});

test('TC-614 a skill file is not part of the prompt checks, skills are checked by syncSkills', async (t) => {
  const files = { ...basePackFiles(), 'skills/bad/SKILL.md': skillFile('worse') };
  const { store } = await makeStore(t, files);
  assert.deepEqual(checkPrompts(store, NEEDS, outputSchemas), []);
  assert.equal(store.problems.filter((entry) => entry.kind === 'skill').length, 1);
});
