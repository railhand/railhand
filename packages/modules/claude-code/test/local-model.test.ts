import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentRunInput, LocalModelTarget, ModuleContext } from '@railhand/core-api';
import { buildAgentRunInput, expectOrchError } from '@railhand/core-testkit';
import provider, { buildArgs, createClaudeCodeRunner, localModelEnv } from '../src/index.ts';
import { baseEnv } from './helpers/fake-claude.ts';
import { NEVER, setupRun, type RunSetup } from './helpers/setup.ts';

const NO_KEY: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 40960,
  maxOutputTokens: 32768,
  inputModalities: ['text'],
  laterSystem: true,
};
const TARGET: LocalModelTarget = { ...NO_KEY, apiKeyEnv: 'SPLASH_API_KEY' };

function local(overrides: Partial<AgentRunInput> = {}): AgentRunInput {
  return buildAgentRunInput({ runDir: '/work/run', cwd: '/work/checkout', model: 'local-model-1', localModel: TARGET, ...overrides });
}

test('TC-1320 a local read-only call has no budget flag, denies WebSearch and keeps dontAsk and the model', () => {
  const args = buildArgs(local({ toolProfile: 'read-only', maxCostUsd: 2.5 }), {});
  assert.ok(!args.includes('--max-budget-usd'));
  const allowed = args.indexOf('--allowedTools');
  assert.deepEqual(args.slice(allowed + 2, allowed + 4), ['--disallowedTools', 'WebSearch']);
  assert.ok(!(args[allowed + 1] ?? '').includes('WebSearch'));
  assert.deepEqual(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 2), ['--permission-mode', 'dontAsk']);
  assert.equal(args[args.indexOf('--model') + 1], 'local-model-1');
});

test('TC-1320 WebSearch is in no list, also in web-research and in a list from the config', () => {
  const research = buildArgs(local({ toolProfile: 'web-research' }), {});
  assert.ok(!(research[research.indexOf('--allowedTools') + 1] ?? '').includes('WebSearch'));
  const config = buildArgs(local({ toolProfile: 'web-research' }), { allowedTools: { 'web-research': ['Read', 'WebSearch'] } });
  const list = config[config.indexOf('--allowedTools') + 1] ?? '';
  assert.ok(list.startsWith('Read,'), list);
  assert.ok(!list.includes('WebSearch'));
  assert.equal(config.filter((arg) => arg === '--disallowedTools').length, 1);
});

test('TC-1320 without a local model the call keeps the budget flag and has no --disallowedTools', () => {
  const args = buildArgs(buildAgentRunInput({ runDir: '/work/run', cwd: '/work/checkout' }), {});
  assert.ok(args.includes('--max-budget-usd'));
  assert.ok(!args.includes('--disallowedTools'));
});

test('TC-1319 the environment of a local run sets the model server and drops the cloud credentials', () => {
  const env = localModelEnv(local({ env: { ...baseEnv(), ANTHROPIC_API_KEY: 'k1', CLAUDE_CODE_OAUTH_TOKEN: 'k2', anthropic_api_key: 'k3', Claude_Code_OAuth_Token: 'k4', NPM_TOKEN: 'npm', SPLASH_API_KEY: 'srv-key' } }));
  assert.equal(env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8000');
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, 'srv-key');
  for (const name of ['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL']) {
    assert.equal(env[name], 'local-model-1', name);
  }
  assert.equal(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '40960');
  assert.equal(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '40960');
  for (const name of ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_AUTO_MODE_SERVER']) assert.equal(env[name], '0', name);
  for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'anthropic_api_key', 'Claude_Code_OAuth_Token']) assert.ok(!(name in env), `${name} is still there`);
  assert.equal(env.NPM_TOKEN, 'npm');
});

test('TC-1319 the token is local when apiKeyEnv is not set or its variable is empty', () => {
  const without = localModelEnv(local({ localModel: NO_KEY, env: { SPLASH_API_KEY: 'x' } }));
  assert.equal(without.ANTHROPIC_AUTH_TOKEN, 'local');
  assert.equal(localModelEnv(local({ env: { SPLASH_API_KEY: '' } })).ANTHROPIC_AUTH_TOKEN, 'local');
  assert.equal(localModelEnv(local({ env: {} })).ANTHROPIC_AUTH_TOKEN, 'local');
});

async function localRunner(setup: RunSetup): Promise<ReturnType<typeof createClaudeCodeRunner>> {
  await Promise.resolve();
  return createClaudeCodeRunner({ ctx: { ...setup.ctx, localModel: { provider: 'splash', baseUrl: TARGET.baseUrl } }, command: setup.fake.command });
}

test('TC-1320 a local run starts the fake claude with the local environment and no splash', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo, resultJson: { summary: 'ok' } });
  const runner = await localRunner(setup);
  const input = { ...setup.input, model: 'local-model-1', localModel: TARGET, env: { ...baseEnv(), ANTHROPIC_API_KEY: 'cloud-key' } };
  const outcome = await runner.run(input, NEVER);
  assert.equal(outcome.status, 'completed');
  const dump = JSON.parse(await readFile(dumpTo, 'utf8')) as { args: string[]; env: Record<string, string> };
  assert.equal(dump.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8000');
  assert.equal(dump.env.ANTHROPIC_AUTH_TOKEN, 'local');
  assert.ok(!('ANTHROPIC_API_KEY' in dump.env));
  assert.ok(!dump.args.includes('--max-budget-usd'));
});

test('TC-1321 a local run reports costUsd 0 although the stream has a cost, and the capabilities name the API', async (t) => {
  const setup = await setupRun(t);
  const runner = await localRunner(setup);
  assert.deepEqual(runner.capabilities.localModelApis, ['anthropic-messages']);
  const outcome = await runner.run({ ...setup.input, model: 'local-model-1', localModel: TARGET }, NEVER);
  assert.equal(outcome.costUsd, 0);
});

test('TC-1335 a local run reports its tokens although its cost is 0', async (t) => {
  const setup = await setupRun(t);
  const runner = await localRunner(setup);
  const outcome = await runner.run({ ...setup.input, model: 'local-model-1', localModel: TARGET }, NEVER);
  assert.equal(outcome.costUsd, 0);
  assert.deepEqual(outcome.usage, { inputTokens: 5400, outputTokens: 1800 });
});

test('TC-1321 a local run that throws has details.costUsd 0', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'api-error-529-cost.jsonl' } });
  const runner = await localRunner(setup);
  const error = await expectOrchError(() => runner.run({ ...setup.input, model: 'local-model-1', localModel: TARGET }, NEVER));
  assert.equal(error.kind, 'transient');
  assert.equal(error.details?.costUsd, 0);
});

test('TC-1322 a context with a local model and an input without a target fail closed and start no process', async (t) => {
  const setup = await setupRun(t);
  const dumpTo = join(setup.root, 'dump.json');
  await setup.fake.configure({ fixture: 'success.jsonl', dumpTo });
  const runner = await localRunner(setup);
  const text = 'claude-code has a local model in its context, but the run has no local model target. The run is not started';
  for (const input of [setup.input, { ...setup.input, localModel: TARGET }, { ...setup.input, localModel: TARGET, model: '' }]) {
    const error = await expectOrchError(() => runner.run(input, NEVER));
    assert.equal(error.kind, 'permanent');
    assert.equal(error.message, text);
  }
  await assert.rejects(access(dumpTo), 'the fake must not start');
});

test('TC-1322 service mode needs no authEnv while ctx.localModel is set, and check() reports no authEnv problem', async (t) => {
  const setup = await setupRun(t, { mode: 'service' });
  const config = provider.configSchema.parse({ claudeCode: { command: setup.fake.command } });
  const noLocal = await expectOrchError(() => provider.create(config, setup.ctx));
  assert.match(noLocal.message, /authEnv/);
  const ctx: ModuleContext = { ...setup.ctx, localModel: { provider: 'splash', baseUrl: TARGET.baseUrl } };
  const instance = await provider.create(config, ctx);
  const result = await provider.check(instance);
  assert.equal(result.ok, true, result.message);
  assert.ok(!result.message.includes('authEnv'));
});

test('TC-1343 mixed mode context allows cloud runs, requires authEnv in service mode, and still fails closed for local runs without model', async (t) => {
  const serviceSetup = await setupRun(t, { mode: 'service' });
  const mixedCtx: ModuleContext = { ...serviceSetup.ctx, localModel: { provider: 'splash', baseUrl: TARGET.baseUrl, roles: ['developer'] } };
  const noAuthCfg = provider.configSchema.parse({ claudeCode: { command: serviceSetup.fake.command } });
  const err = await expectOrchError(() => provider.create(noAuthCfg, mixedCtx));
  assert.match(err.message, /authEnv/);
  const withAuthCfg = provider.configSchema.parse({ claudeCode: { command: serviceSetup.fake.command, authEnv: 'ANTHROPIC_API_KEY' } });
  const instance = await provider.create(withAuthCfg, mixedCtx);
  const checked = await provider.check(instance);
  assert.equal(checked.ok, false);
  assert.match(checked.message, /ANTHROPIC_API_KEY/);

  const localSetup = await setupRun(t);
  const runner = createClaudeCodeRunner({ ctx: { ...localSetup.ctx, localModel: { provider: 'splash', baseUrl: TARGET.baseUrl, roles: ['developer'] } }, command: localSetup.fake.command });
  // Cloud run (no input.localModel) succeeds and reports real cost.
  const cloud = await runner.run({ ...localSetup.input, model: 'claude-sonnet-5.5' }, NEVER);
  assert.equal(cloud.status, 'completed');
  assert.ok((cloud.costUsd ?? 0) > 0);
  // Local run without model still fails closed.
  const missingModel = await expectOrchError(() => runner.run({ ...localSetup.input, localModel: TARGET }, NEVER));
  assert.equal(missingModel.kind, 'permanent');
});
