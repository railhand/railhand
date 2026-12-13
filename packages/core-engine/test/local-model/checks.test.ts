import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentCapabilities, LocalModelTarget } from '@railhand/core-api';
import { localModelDoctorLines, localModelStartErrors } from '../../src/local-model/checks.ts';
import { LocalModelSchema } from '../../src/local-model/config.ts';
import type { LocalModelProbe } from '../../src/local-model/probe.ts';

const BASE: AgentCapabilities = { webSearch: false, model: true, skills: false, costReport: false };

function errors(agentId: string, provider: string, apis: AgentCapabilities['localModelApis']): string[] {
  const config = LocalModelSchema.parse({ provider, baseUrl: 'http://127.0.0.1:8000' });
  const probe: LocalModelProbe = { target: target(), servedModels: ['m'], defaultModel: 'm' };
  const capabilities = apis === undefined ? BASE : { ...BASE, localModelApis: apis };
  return localModelStartErrors({ config, probe, agentId, capabilities, roles: [] }).map((error) => error.message);
}

function target(): LocalModelTarget {
  return { provider: 'splash', baseUrl: 'http://127.0.0.1:8000', contextWindow: 40960, maxOutputTokens: 32768, inputModalities: ['text', 'image'], laterSystem: false };
}

const TEXT = (id: string, provider: string): string =>
  `The agent module ${id} cannot use a local model of provider ${provider}. Use claude-code (splash, anthropic-compatible) or pi (splash, openai-compatible), or remove localModel`;

test('TC-260 an agent module without a matching API is a start error, a matching one is not', () => {
  assert.deepEqual(errors('cursor-cli', 'splash', undefined), [TEXT('cursor-cli', 'splash')]);
  assert.deepEqual(errors('cursor-cli', 'splash', []), [TEXT('cursor-cli', 'splash')]);
  assert.deepEqual(errors('claude-code', 'openai-compatible', ['anthropic-messages']), [TEXT('claude-code', 'openai-compatible')]);
  assert.deepEqual(errors('pi', 'anthropic-compatible', ['openai-completions']), [TEXT('pi', 'anthropic-compatible')]);
  assert.deepEqual(errors('claude-code', 'splash', ['anthropic-messages']), []);
  assert.deepEqual(errors('pi', 'splash', ['openai-completions']), []);
});

test('TC-260 a role with a model that is not served is a start error, and the same text is given once', () => {
  const config = LocalModelSchema.parse({ provider: 'splash' });
  const probe: LocalModelProbe = { target: target(), servedModels: ['m1'], defaultModel: 'm1' };
  const chain = [{ value: 'opus', key: 'agent.model' }];
  const roles = [{ id: 'writer', chain }, { id: 'reviewer', chain }];
  const result = localModelStartErrors({ config, probe, agentId: 'pi', capabilities: { ...BASE, localModelApis: ['openai-completions'] }, roles });
  assert.deepEqual(result.map((error) => error.message), ['The model opus of agent.model is not served at http://127.0.0.1:8000. Served: m1']);
});

test('TC-262 the doctor line of a good probe, and the warning for http to another computer', () => {
  const config = LocalModelSchema.parse({ provider: 'openai-compatible', baseUrl: 'http://10.0.0.5:8000' });
  const probe: LocalModelProbe = { target: { ...target(), baseUrl: 'http://10.0.0.5:8000' }, servedModels: ['m'], defaultModel: 'local-model-1' };
  const good = localModelDoctorLines(config, { probe });
  assert.deepEqual(good.lines, [
    'Local model: openai-compatible at http://10.0.0.5:8000, model local-model-1, 40960 context tokens, input text, image',
    'warning: localModel.baseUrl uses http to another computer. The key and the code go over the network without TLS',
  ]);
  assert.equal(good.failed, false);
  const bad = localModelDoctorLines(config, { error: 'No local model server answers at http://10.0.0.5:8000. Start it first.' });
  assert.equal(bad.failed, true);
  assert.equal(bad.lines[0], 'error: local model: No local model server answers at http://10.0.0.5:8000. Start it first.');
  assert.equal(bad.lines[1]?.startsWith('warning: localModel.baseUrl uses http'), true);
});

test('TC-262 no warning for 127.0.0.1, localhost, ::1 and https', () => {
  const probe: LocalModelProbe = { target: target(), servedModels: ['m'], defaultModel: 'm' };
  for (const baseUrl of ['http://127.0.0.1:8000', 'http://localhost:8000', 'http://[::1]:8000', 'https://models.yourcompany.example']) {
    const config = LocalModelSchema.parse({ provider: 'openai-compatible', baseUrl });
    assert.equal(localModelDoctorLines(config, { probe }).lines.length, 1, baseUrl);
  }
});
