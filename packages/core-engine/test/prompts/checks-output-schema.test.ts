import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputSchemas } from '@railhand/core-api';
import { checkPrompts } from '../../src/prompts/checks.ts';
import { basePackFiles, makeStore, PACK, promptFile } from './helpers.ts';

test('a review check whose prompt has another output schema than findings is a start error', async (t) => {
  const files = { ...basePackFiles(), 'prompts/review/review-kotlin.md': promptFile('review-kotlin', { role: 'quality-engineer', schema: 'agent-result', variables: ['diff'], body: '{{diff}}' }) };
  const { store } = await makeStore(t, files);
  const check = { id: 'kt', prompt: 'review-kotlin', role: 'quality-engineer', packageName: PACK };
  const errors = checkPrompts(store, { promptIds: [], coreApi: 1, reviewChecks: [check] }, outputSchemas);
  const found = errors.find((entry) => entry.code === 'review-check-schema');
  assert.ok(found, errors.map((entry) => entry.message).join('\n'));
  assert.match(found.message, /review check kt/);
  assert.match(found.message, /agent-result/);
});

test('a review check with the output schema findings is fine', async (t) => {
  const files = { ...basePackFiles(), 'prompts/review/review-kotlin.md': promptFile('review-kotlin', { role: 'quality-engineer', schema: 'findings', variables: ['diff'], body: '{{diff}}' }) };
  const { store } = await makeStore(t, files);
  const check = { id: 'kt', prompt: 'review-kotlin', role: 'quality-engineer', packageName: PACK };
  assert.deepEqual(checkPrompts(store, { promptIds: [], coreApi: 1, reviewChecks: [check] }, outputSchemas), []);
});

test('a review check that names a prompt that does not exist is a start error', async (t) => {
  const { store } = await makeStore(t);
  const check = { id: 'kt', prompt: 'review-kotlin-typo', role: 'quality-engineer', packageName: PACK };
  const errors = checkPrompts(store, { promptIds: [], coreApi: 1, reviewChecks: [check] }, outputSchemas);
  assert.deepEqual(errors.map((entry) => entry.code), ['review-check-prompt']);
  assert.match(errors[0]?.message ?? '', /review check kt uses the prompt review-kotlin-typo, which no pack or plugin gives/);
});

test('a review check prompt may use only the variables that Gate 6 gives', async (t) => {
  const prompt = (variables: string[]): string => promptFile('review-kotlin', { role: 'quality-engineer', schema: 'findings', variables, body: 'Review.' });
  const check = { id: 'kt', prompt: 'review-kotlin', role: 'quality-engineer', packageName: PACK };
  const needs = { promptIds: [], coreApi: 1, reviewChecks: [check] };
  const bad = await makeStore(t, { ...basePackFiles(), 'prompts/review/review-kotlin.md': prompt(['diff', 'issueKey']) });
  const errors = checkPrompts(bad.store, needs, outputSchemas);
  assert.deepEqual(errors.map((entry) => entry.code), ['review-check-variable']);
  assert.match(errors[0]?.message ?? '', /review check kt .*issueKey/);
  const all = ['specPart', 'diff', 'gateResults', 'reviewTarget', 'repoKnowledge', 'leadHint', 'extraContext'];
  const good = await makeStore(t, { ...basePackFiles(), 'prompts/review/review-kotlin.md': prompt(all) });
  assert.deepEqual(checkPrompts(good.store, needs, outputSchemas), []);
});
