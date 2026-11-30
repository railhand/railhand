import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { agentEnvAllow, modelCredentials } from '../../src/engine/services-build.ts';
import { buildAgentEnv } from '../../src/runs/sandbox.ts';

const CONFIG = {
  claudeCode: { authEnv: 'ANTHROPIC_API_KEY' },
  jira: { authEnv: 'JIRA_TOKEN' },
  cursorCli: { authEnv: 'CURSOR_API_KEY' },
  mode: 'local',
};

test('only the block of the agent module gives a model credential', () => {
  assert.deepEqual(modelCredentials(CONFIG, ['claudeCode']), ['ANTHROPIC_API_KEY']);
  assert.deepEqual(modelCredentials(CONFIG, ['cursorCli']), ['CURSOR_API_KEY']);
  assert.deepEqual(modelCredentials(CONFIG, ['missing']), []);
});

test('without manifest keys the block key follows the module ID, and a tracker token never reaches the agent env', () => {
  const core = CoreConfigSchema.parse({});
  const allow = agentEnvAllow(CONFIG, core);
  assert.deepEqual(allow.modelCredentials, ['ANTHROPIC_API_KEY']);
  const env = buildAgentEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'a', JIRA_TOKEN: 'j', CURSOR_API_KEY: 'c' }, allow);
  assert.deepEqual(env, { PATH: '/bin', ANTHROPIC_API_KEY: 'a' });
  const cursor = CoreConfigSchema.parse({ modules: { agent: 'cursor-cli' } });
  assert.deepEqual(agentEnvAllow(CONFIG, cursor).modelCredentials, ['CURSOR_API_KEY']);
});
