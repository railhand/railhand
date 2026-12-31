import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectOrchError, tempDir } from '@railhand/core-testkit';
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

test('TC-1316 a flag that the CLI does not know is a warning, and a version number is not', async (t) => {
  const { check } = await createInstance(t, { extraArgs: ['--brand-new'] }, { fake: { unknownFlags: ['--max-turns', '--brand-new'], version: '9.9.9 (Claude Code)' } });
  const result = await check();
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', /--max-turns, --brand-new|--brand-new, --max-turns/);
});

test('TC-1316 an unknown --disallowedTools of a run with a local model is a warning', async (t) => {
  const { check } = await createInstance(t, {}, { fake: { unknownFlags: ['--disallowedTools'] } });
  const result = await check();
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', /--disallowedTools/);
});

test('TC-1316 a CLI that knows every flag gives no warning, and the probes use no prompt', async (t) => {
  const probesTo = join(await tempDir(t), 'probes.txt');
  const { check } = await createInstance(t, {}, { fake: { probesTo } });
  const result = await check();
  assert.equal(result.ok, true);
  assert.equal(result.warnings, undefined);
  const flags = (await readFile(probesTo, 'utf8')).trim().split('\n');
  for (const flag of ['--max-turns', '--max-budget-usd', '--permission-mode', '--allowedTools', '--setting-sources', '--strict-mcp-config', '--add-dir', '--settings', '--model', '--effort', '--output-format', '--verbose']) {
    assert.ok(flags.includes(flag), `the flag ${flag} is probed`);
  }
  assert.ok(!flags.includes('-p'), 'the flag -p is not probed, because the probe uses it');
  assert.ok(flags.every((flag) => flag.startsWith('-')), 'a probe never has a prompt');
});

test('TC-1316 a missing binary gives the problem and no flag warning', async () => {
  const ctx = await makeContext();
  const config = provider.configSchema.parse({ claudeCode: { command: join(await FIXTURES_ROOT(), 'no-such-claude') } });
  const result = await provider.check(await provider.create(config, ctx));
  assert.equal(result.ok, false);
  assert.equal(result.warnings, undefined);
});

test('TC-1306 doctor warns when authEnv names a variable that claude does not read', async (t) => {
  const { check } = await createInstance(t, { authEnv: 'TEAM_CLAUDE_KEY' }, { mode: 'service', secrets: { TEAM_CLAUDE_KEY: 'sk-test' } });
  const result = await check();
  assert.equal(result.ok, true);
  assert.equal(result.warnings?.length, 1);
  assert.match(result.warnings[0] ?? '', /TEAM_CLAUDE_KEY.*ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_AUTH_TOKEN/);
  for (const authEnv of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN']) {
    const known = await createInstance(t, { authEnv });
    assert.equal((await known.check()).warnings, undefined, authEnv);
  }
});

test('a claude --version that fails makes doctor fail with the exit code', async (t) => {
  const { check, setup } = await createInstance(t, {}, { fake: { versionExitCode: 3 } });
  const result = await check();
  assert.equal(result.ok, false);
  assert.match(result.message, /"[^"]* --version" failed with exit code 3/);
  const error = await expectOrchError(() => setup.runner.version());
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /exit code 3/);
});
