import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LocalModelTarget } from '@railhand/core-api';
import { piModelsJson } from '../src/index.ts';

const SPLASH: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 40960,
  maxOutputTokens: 32768,
  inputModalities: ['text', 'image'],
  laterSystem: true,
  apiKeyEnv: 'SPLASH_API_KEY',
};

test('TC-1326 the models file of a splash target equals the example of the design', () => {
  assert.deepEqual(piModelsJson(SPLASH, 'local-model-1'), {
    providers: {
      'railhand-local': {
        baseUrl: 'http://127.0.0.1:8000/v1',
        api: 'openai-completions',
        apiKey: '$SPLASH_API_KEY',
        models: [
          {
            id: 'local-model-1',
            reasoning: true,
            thinkingLevelMap: { off: 'none' },
            input: ['text', 'image'],
            contextWindow: 40960,
            maxTokens: 32768,
            compat: { supportsMidConvoSystemMessages: true },
          },
        ],
      },
    },
  });
});

test('TC-1326 a target without a key, with text only and without laterSystem has apiKey local and no compat', () => {
  const target: LocalModelTarget = { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:9000/proxy', contextWindow: 8192, maxOutputTokens: 1000, inputModalities: ['text'], laterSystem: false };
  const file = piModelsJson(target, 'm');
  const provider = file.providers['railhand-local'];
  assert.ok(provider);
  assert.equal(provider.apiKey, 'local');
  assert.equal(provider.baseUrl, 'http://127.0.0.1:9000/proxy/v1');
  const [model] = provider.models;
  assert.ok(model);
  assert.deepEqual(model.input, ['text']);
  assert.ok(!('compat' in model));
});

test('TC-1326 no apiKey starts with ! and the file never holds a key value', () => {
  const text = JSON.stringify(piModelsJson(SPLASH, 'm'));
  assert.ok(!text.includes('"apiKey":"!'));
  assert.ok(text.includes('"$SPLASH_API_KEY"'));
  assert.equal(piModelsJson({ ...SPLASH, apiKeyEnv: '' }, 'm').providers['railhand-local']?.apiKey, 'local');
});
