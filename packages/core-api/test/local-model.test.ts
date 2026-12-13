import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCAL_MODEL_APIS } from '../src/index.ts';

test('TC-114 LOCAL_MODEL_APIS lists the API of each provider', () => {
  assert.deepEqual(LOCAL_MODEL_APIS.splash, ['anthropic-messages', 'openai-completions']);
  assert.deepEqual(LOCAL_MODEL_APIS['openai-compatible'], ['openai-completions']);
  assert.deepEqual(LOCAL_MODEL_APIS['anthropic-compatible'], ['anthropic-messages']);
  assert.deepEqual(Object.keys(LOCAL_MODEL_APIS).sort(), ['anthropic-compatible', 'openai-compatible', 'splash']);
});
