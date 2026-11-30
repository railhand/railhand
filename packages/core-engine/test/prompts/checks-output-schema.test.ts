import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputSchemas } from '@railhand/core-api';
import { checkPrompts } from '../../src/prompts/checks.ts';
import { basePackFiles, makeStore, promptFile } from './helpers.ts';

test('a review check whose prompt has another output schema than findings is a start error', async (t) => {
  const files = { ...basePackFiles(), 'prompts/review/review-kotlin.md': promptFile('review-kotlin', { role: 'quality-engineer', schema: 'agent-result', variables: ['diff'], body: '{{diff}}' }) };
  const { store } = await makeStore(t, files);
  const check = { id: 'kt', prompt: 'review-kotlin', role: 'quality-engineer' };
  const errors = checkPrompts(store, { promptIds: [], coreApi: 1, reviewChecks: [check] }, outputSchemas);
  const found = errors.find((entry) => entry.code === 'review-check-schema');
  assert.ok(found, errors.map((entry) => entry.message).join('\n'));
  assert.match(found.message, /review check kt/);
  assert.match(found.message, /agent-result/);
});

test('a review check with the output schema findings is fine', async (t) => {
  const files = { ...basePackFiles(), 'prompts/review/review-kotlin.md': promptFile('review-kotlin', { role: 'quality-engineer', schema: 'findings', variables: ['diff'], body: '{{diff}}' }) };
  const { store } = await makeStore(t, files);
  const check = { id: 'kt', prompt: 'review-kotlin', role: 'quality-engineer' };
  assert.deepEqual(checkPrompts(store, { promptIds: [], coreApi: 1, reviewChecks: [check] }, outputSchemas), []);
});
