import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Role } from '@railhand/core-api';
import { checkEffort } from '../../src/prompts/effort.ts';
import { resolveRole } from '../../src/prompts/roles.ts';
import { basePackFiles, makeStore, roleFile } from './helpers.ts';

const ROLE: Role = { id: 'r', title: 't', description: 'd', skills: [], model: '', charter: 'c' };
const LEVELS = ['low', 'medium', 'high'];

test('TC-625 the effort of a role: the config, then the role file, then the default of the agent block', () => {
  const file = { ...ROLE, effort: 'low' };
  assert.equal(resolveRole(file, { effort: 'high' }, { effort: 'medium' }).effort, 'high');
  assert.equal(resolveRole(file, { effort: '' }, { effort: 'medium' }).effort, 'low');
  assert.equal(resolveRole(file, undefined, { effort: 'medium' }).effort, 'low');
  assert.equal(resolveRole(ROLE, undefined, { effort: 'medium' }).effort, 'medium');
  assert.equal(resolveRole(ROLE, undefined, undefined).effort, undefined, 'no effort anywhere gives no key');
  assert.deepEqual(resolveRole(ROLE, undefined, { effort: '' }), ROLE);
});

test('TC-625 the word default stops the search, so the role gets no effort and the agent uses its own', () => {
  assert.equal(resolveRole({ ...ROLE, effort: 'low' }, { effort: 'default' }, { effort: 'medium' }).effort, '');
  assert.equal(resolveRole({ ...ROLE, effort: 'default' }, undefined, { effort: 'medium' }).effort, '');
  assert.equal(resolveRole(ROLE, undefined, { effort: 'default' }).effort ?? '', '');
});

test('TC-625 the model follows the same order and the same word default, with the default of the agent block last', () => {
  const file = { ...ROLE, model: 'file-model' };
  assert.equal(resolveRole(file, { model: 'cfg-model' }, { model: 'all-model' }).model, 'cfg-model');
  assert.equal(resolveRole(file, undefined, { model: 'all-model' }).model, 'file-model');
  assert.equal(resolveRole(ROLE, undefined, { model: 'all-model' }).model, 'all-model');
  assert.equal(resolveRole(file, { model: 'default' }, { model: 'all-model' }).model, '');
});

test('TC-625 a role file can have effort, and it is kept as text', async (t) => {
  const files = { ...basePackFiles(), 'roles/developer.md': roleFile('developer', { extra: 'effort: high' }) };
  const { store } = await makeStore(t, files);
  assert.deepEqual(store.problems, []);
  assert.equal(store.role('developer').effort, 'high');
  assert.equal(store.role('architect').effort, '');
});

test('TC-627 an effort that the agent does not know is an error, and it names the key and the levels', async (t) => {
  const { store } = await makeStore(t);
  const errors = checkEffort(store, { agent: { effort: 'turbo' }, roles: { developer: { effort: 'extreme' } } }, LEVELS);
  assert.equal(errors.length, 2);
  assert.match(errors.join('\n'), /roles\.developer\.effort.*extreme.*low, medium, high/);
  assert.match(errors.join('\n'), /agent\.effort.*turbo.*low, medium, high/);
});

test('TC-627 an effort in a role file is checked too, and the word default and an empty effort are always fine', async (t) => {
  const files = { ...basePackFiles(), 'roles/developer.md': roleFile('developer', { extra: 'effort: turbo' }) };
  const { store } = await makeStore(t, files);
  const bad = checkEffort(store, { agent: { effort: '' }, roles: {} }, LEVELS);
  assert.equal(bad.length, 1);
  assert.match(bad[0] ?? '', /roles\/developer\.md.*turbo/);
  assert.deepEqual(checkEffort(store, { agent: { effort: 'default' }, roles: { developer: { effort: 'default' } } }, LEVELS), []);
  assert.equal(checkEffort(store, { agent: { effort: '' }, roles: { developer: { effort: '' } } }, LEVELS).length, 1);
});

test('TC-627 an agent without effort levels refuses the effort of a role, and ignores the default of the agent block', async (t) => {
  const files = { ...basePackFiles(), 'roles/architect.md': roleFile('architect', { extra: 'effort: high' }) };
  const { store } = await makeStore(t, files);
  const errors = checkEffort(store, { agent: { effort: 'high' }, roles: { developer: { effort: 'high' } } }, undefined);
  assert.equal(errors.length, 2);
  assert.match(errors.join('\n'), /roles\.developer\.effort.*does not support/);
  assert.match(errors.join('\n'), /roles\/architect\.md.*does not support/);
  const quiet = await makeStore(t);
  assert.deepEqual(checkEffort(quiet.store, { agent: { effort: 'high' }, roles: {} }, undefined), []);
  assert.deepEqual(checkEffort(quiet.store, { agent: { effort: 'high' }, roles: { developer: { effort: 'default' } } }, undefined), []);
});
