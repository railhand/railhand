import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { agentEnvAllow } from '../../src/engine/services-build.ts';
import { buildAgentEnv } from '../../src/runs/sandbox.ts';

test('TC-606 build credentials come from agent.buildCredentials and reach the sandbox env of an agent run', () => {
  const none = CoreConfigSchema.parse({});
  assert.deepEqual(none.agent.buildCredentials, []);
  const core = CoreConfigSchema.parse({ agent: { buildCredentials: ['NEXUS_TOKEN'] } });
  const allow = agentEnvAllow({ claudeCode: { authEnv: 'ANTHROPIC_API_KEY' } }, core);
  assert.deepEqual(allow, { modelCredentials: ['ANTHROPIC_API_KEY'], buildCredentials: ['NEXUS_TOKEN'] });
  const base = { PATH: '/usr/bin', NEXUS_TOKEN: 'n1', ANTHROPIC_API_KEY: 'a1', GITHUB_TOKEN: 'g1', OTHER: 'x' };
  assert.deepEqual(buildAgentEnv(base, allow), { PATH: '/usr/bin', NEXUS_TOKEN: 'n1', ANTHROPIC_API_KEY: 'a1' });
  assert.deepEqual(buildAgentEnv(base, agentEnvAllow({ claudeCode: { authEnv: 'ANTHROPIC_API_KEY' } }, none)), { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'a1' });
});

test('TC-606 Gradle project property names with lower case letters come from the config and reach the sandbox env', () => {
  const names = ['ORG_GRADLE_PROJECT_artifactorycloud_user', 'ORG_GRADLE_PROJECT_artifactorycloud_password'];
  const core = CoreConfigSchema.parse({ agent: { buildCredentials: names } });
  const allow = agentEnvAllow({ claudeCode: { authEnv: 'ANTHROPIC_API_KEY' } }, core);
  assert.deepEqual(allow.buildCredentials, names);
  const base = { PATH: '/usr/bin', [names[0] ?? '']: 'u1', [names[1] ?? '']: 'p1', ORG_GRADLE_PROJECT_other: 'o' };
  assert.deepEqual(buildAgentEnv(base, allow), { PATH: '/usr/bin', [names[0] ?? '']: 'u1', [names[1] ?? '']: 'p1' });
});
