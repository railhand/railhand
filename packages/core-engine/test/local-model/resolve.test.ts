import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LocalModelTarget, Role } from '@railhand/core-api';
import { LocalModelSchema } from '../../src/local-model/config.ts';
import type { LocalModelProbe } from '../../src/local-model/probe.ts';
import { resolveRoleModel } from '../../src/local-model/resolve.ts';
import { roleModelChain } from '../../src/prompts/roles.ts';

function role(id: string, model = ''): Role {
  return { id, title: id, description: id, skills: [], model, charter: '' };
}

function target(): LocalModelTarget {
  return { provider: 'splash', baseUrl: 'http://127.0.0.1:8000', contextWindow: 1000, maxOutputTokens: 100, inputModalities: ['text'], laterSystem: false };
}

function probeOf(served: string[], defaultModel: string): LocalModelProbe {
  return { target: target(), servedModels: served, defaultModel };
}

function pick(file: Role, override: { model?: string } | undefined, agentModel: string, config: Record<string, unknown>, probe: LocalModelProbe) {
  const block = LocalModelSchema.parse({ provider: 'splash', ...config });
  return resolveRoleModel(roleModelChain(file, override, { model: agentModel }), block, probe);
}

test('TC-261 the model of a role is the first value that is not empty and not default, with its key', () => {
  const probe = probeOf(['local-model-1', 'm2'], 'local-model-1');
  const config = { model: 'local-model-1' };
  assert.deepEqual(pick(role('developer'), { model: 'm2' }, '', config, probe), { model: 'm2', key: 'roles.developer.model' });
  assert.deepEqual(pick(role('reviewer'), { model: 'default' }, '', config, probe), { model: 'local-model-1', key: 'localModel.model' });
  assert.deepEqual(pick(role('tester', 'm2'), { model: 'default' }, '', config, probe), { model: 'm2', key: 'roles/tester.md' });
  assert.deepEqual(pick(role('writer'), undefined, '', config, probe), { model: 'local-model-1', key: 'localModel.model' });
  assert.deepEqual(pick(role('writer'), undefined, 'm2', config, probe), { model: 'm2', key: 'agent.model' });
});

test('TC-261 without localModel.model the default model of the probe is used', () => {
  const result = pick(role('writer'), undefined, 'default', {}, probeOf(['a', 'b'], 'a'));
  assert.deepEqual(result, { model: 'a', key: 'the first model of the server' });
});

test('TC-261 a model that is not served is an error with the key and the served list', () => {
  const probe = probeOf(['local-model-1', 'm2'], 'local-model-1');
  const result = pick(role('architect'), { model: 'opus' }, '', {}, probe);
  assert.ok('error' in result);
  assert.equal(result.error.message, 'The model opus of roles.architect.model is not served at http://127.0.0.1:8000. Served: local-model-1, m2');
});

test('TC-261 more than 20 served models are cut to 20 with the number of the rest', () => {
  const served = Array.from({ length: 25 }, (_, index) => `m${String(index + 1).padStart(2, '0')}`);
  const result = pick(role('writer'), undefined, 'opus', {}, probeOf(served, 'm01'));
  assert.ok('error' in result);
  assert.equal(result.error.message, `The model opus of agent.model is not served at http://127.0.0.1:8000. Served: ${served.slice(0, 20).join(', ')} (+5 more)`);
});

test('TC-261 roleModelChain gives the three values of AC-604.4 with their keys in order', () => {
  const chain = roleModelChain(role('tester', 'm2'), { model: 'a' }, { model: 'b' });
  assert.deepEqual(chain, [
    { value: 'a', key: 'roles.tester.model' },
    { value: 'm2', key: 'roles/tester.md' },
    { value: 'b', key: 'agent.model' },
  ]);
});
