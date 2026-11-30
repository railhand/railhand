import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { FIXTURES } from './helpers/fake-claude.ts';
import { makeContext, setupRun } from './helpers/setup.ts';

async function createInstance(
  t: Parameters<typeof setupRun>[0],
  config: Record<string, unknown>,
  setup: Parameters<typeof setupRun>[1] = {},
): Promise<{ check: () => ReturnType<typeof provider.check>; setup: Awaited<ReturnType<typeof setupRun>> }> {
  const prepared = await setupRun(t, setup);
  const parsed = provider.configSchema.parse({ claudeCode: { command: prepared.fake.command, ...config } });
  const instance = await provider.create(parsed, prepared.ctx);
  return { check: () => provider.check(instance), setup: prepared };
}

test('TC-1306 service mode with an empty authEnv variable fails, and any CLI version gives no warning', async (t) => {
  const { check } = await createInstance(t, { authEnv: 'ANTHROPIC_API_KEY' }, { mode: 'service', secrets: { ANTHROPIC_API_KEY: '' }, fake: { version: '9.9.9 (Claude Code)' } });
  const result = await check();
  assert.equal(result.ok, false);
  assert.match(result.message, /ANTHROPIC_API_KEY/);
  assert.equal(result.warnings, undefined, 'a newer CLI version is no problem (AC-1302.2)');
});

test('TC-1306 service mode with a set variable passes without warnings', async (t) => {
  const { check } = await createInstance(t, { authEnv: 'ANTHROPIC_API_KEY' }, { mode: 'github-actions', secrets: { ANTHROPIC_API_KEY: 'sk-test' } });
  const result = await check();
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings ?? [], []);
});

test('TC-1306 local mode needs no authEnv, and a new version gives no warning', async (t) => {
  const { check } = await createInstance(t, {}, { fake: { version: '9.9.9 (Claude Code)' } });
  const result = await check();
  assert.equal(result.ok, true);
  assert.equal(result.warnings, undefined);
});

test('TC-1306 service mode without authEnv in the config stops at create', async (t) => {
  const prepared = await setupRun(t, { mode: 'service' });
  const config = provider.configSchema.parse({ claudeCode: { command: prepared.fake.command } });
  const error = await expectOrchError(() => provider.create(config, prepared.ctx));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /authEnv/);
});

test('TC-1306 a missing binary fails the check', async (t) => {
  const ctx = await makeContext();
  const config = provider.configSchema.parse({ claudeCode: { command: join(await FIXTURES_ROOT(), 'no-such-claude') } });
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, false);
  assert.match(result.message, /claude/i);
  t.diagnostic('missing binary handled');
});

test('TC-1306 the config block is strict and has defaults', () => {
  const parsed = provider.configSchema.parse({});
  assert.deepEqual(parsed, { claudeCode: { command: 'claude', extraArgs: [] } });
  assert.throws(() => provider.configSchema.parse({ claudeCode: { nope: 1 } }));
  assert.throws(() => provider.configSchema.parse({ claudeCode: { authEnv: 'lower' } }));
});

function FIXTURES_ROOT(): Promise<string> {
  return Promise.resolve(join(FIXTURES, '..'));
}
