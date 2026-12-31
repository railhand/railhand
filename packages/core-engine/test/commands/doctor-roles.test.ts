import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { testModuleContext } from '@railhand/core-testkit';
import { doctorCommand } from '../../src/commands/doctor.ts';
import { LocalModelSchema } from '../../src/local-model/config.ts';
import type { LocalModelStart } from '../../src/local-model/start.ts';
import { startModules } from '../../src/plugins/start-modules.ts';
import { moduleManifest, type FakePlugin } from '../plugins/helpers.ts';
import { CONFIG, output, prepare } from './helpers.ts';

const roleFile = (id: string, lines = ''): string => `---\nid: ${id}\ntitle: ${id}\ndescription: A role\n${lines}---\nThe charter.\n`;

const PACK: FakePlugin = {
  name: '@railhand/prompts',
  manifest: { kind: 'prompt-pack', coreApi: 1 },
  files: {
    'roles/architect.md': roleFile('architect', 'model: file-model\n'),
    'roles/developer.md': roleFile('developer'),
    'roles/tester.md': roleFile('tester', 'model: file-model\neffort: low\n'),
  },
};

/** An agent module whose runner has the given capabilities. */
function agentPlugin(capabilities: string): FakePlugin {
  const code = `export default {
  id: 'claude-code',
  configSchema: { safeParse: (value) => ({ success: true, data: value }) },
  create: async () => ({ adapters: [{ port: 'AgentRunner', id: 'claude-code', adapter: { capabilities: ${capabilities} } }] }),
  check: async () => ({ ok: true, message: 'fine' }),
};
`;
  return { name: 'pkg-claude-code', manifest: moduleManifest('claude-code', { provides: { adapters: [{ port: 'AgentRunner', id: 'claude-code' }] } }), code };
}

const EVERYTHING = `{ model: true, effortLevels: ['low', 'medium', 'high'] }`;

const ROLES = `agent: { model: agent-model, effort: medium }
roles:
  architect: { model: default }
  developer: { effort: high }
`;

/** The lines below `Roles (model, effort):` of a `doctor` run. */
async function roleLinesOfDoctor(t: TestContext, capabilities: string, yaml: string, localModel?: LocalModelStart): Promise<string[]> {
  const { prepared } = await prepare(t, `${CONFIG.replace('agent: markdown', 'agent: claude-code')}${yaml}`, {}, { plugins: [PACK, agentPlugin(capabilities)] });
  const { loaded, registry } = prepared;
  const modules = await startModules({ config: loaded.config, registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  const exec = () => Promise.resolve({ exitCode: 0, stdout: '8.20.0', stderr: '', timedOut: false, stalled: false });
  await doctorCommand({ prepared, exec, startErrors: [], modules, env: {}, ...(localModel === undefined ? {} : { localModel }) }, out);
  const start = out.lines.indexOf('Roles (model, effort):');
  if (start === -1) return [];
  return out.lines.slice(start + 1).filter((line, index, rest) => rest.slice(0, index + 1).every((entry) => entry.startsWith('  ')));
}

test('TC-287 doctor prints the model and the effort of each role in the order of D-63, and default for none', async (t) => {
  assert.deepEqual(await roleLinesOfDoctor(t, EVERYTHING, ROLES), [
    '  architect: model default, effort medium',
    '  developer: model agent-model, effort high',
    '  tester: model file-model, effort low',
  ]);
});

test('TC-287 doctor shows default for a value that the agent module does not take', async (t) => {
  assert.deepEqual(await roleLinesOfDoctor(t, '{ model: false }', ROLES), [
    '  architect: model default, effort default',
    '  developer: model default, effort default',
    '  tester: model default, effort default',
  ]);
});

test('TC-287 doctor names the served model of a local role, and unknown when the server did not answer', async (t) => {
  const block = LocalModelSchema.parse({ provider: 'splash', roles: ['architect', 'developer'] });
  const yaml = `${ROLES}localModel: { provider: splash, roles: [architect, developer] }\n`;
  const target = { provider: block.provider, baseUrl: block.baseUrl, contextWindow: 32768, maxOutputTokens: 4096, inputModalities: ['text' as const], laterSystem: false };
  const answered: LocalModelStart = { block, errors: [], outcome: { probe: { target, servedModels: ['served-model'], defaultModel: 'served-model' } } };
  // `default` does not end the search of a local role, so the architect gets `file-model`, which the server does not serve.
  // `agent.model` is only for the cloud roles.
  assert.deepEqual(await roleLinesOfDoctor(t, EVERYTHING, yaml, answered), [
    '  architect: model unknown, effort medium',
    '  developer: model served-model, effort high',
    '  tester: model file-model, effort low',
  ]);
  const silent: LocalModelStart = { block, errors: [], outcome: { error: 'No local model server answers' } };
  assert.deepEqual(await roleLinesOfDoctor(t, EVERYTHING, yaml, silent), [
    '  architect: model unknown, effort medium',
    '  developer: model unknown, effort high',
    '  tester: model file-model, effort low',
  ]);
});
