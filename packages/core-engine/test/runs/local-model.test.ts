import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LocalModelTarget } from '@railhand/core-api';
import type { LocalModelProbe } from '../../src/local-model/probe.ts';
import { roleFile } from '../prompts/helpers.ts';
import { checkReadOnly, snapshotRun } from '../../src/runs/guard.ts';
import { makeRunner, runPackFiles, VALID_AGENT_RESULT, VALID_FINDINGS, writes } from './helpers.ts';
import type { RunnerOptions } from './helpers.ts';

const TARGET: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 40960,
  maxOutputTokens: 32768,
  inputModalities: ['text'],
  laterSystem: false,
  apiKeyEnv: 'SPLASH_API_KEY',
};

const PROBE: LocalModelProbe = { target: TARGET, servedModels: ['local-model-1', 'm2'], defaultModel: 'local-model-1' };
const DROP = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'];

/** The pack of the runner tests, with roles that have no model of their own. */
function localFiles(): Record<string, string> {
  return {
    ...runPackFiles(),
    'roles/architect.md': roleFile('architect', {}),
    'roles/developer.md': roleFile('developer', { skills: ['code-smells'] }),
    'roles/quality-engineer.md': roleFile('quality-engineer', {}),
  };
}

function local(options: RunnerOptions = {}): RunnerOptions {
  return {
    files: localFiles(),
    capabilities: { localModelApis: ['anthropic-messages'] },
    ...options,
    config: { localModel: { provider: 'splash', apiKeyEnv: 'SPLASH_API_KEY' }, ...options.config },
    deps: { local: { probe: PROBE, drop: DROP }, ...options.deps },
  };
}

test('TC-629 every run gets the target and the model: a unit, a repair run and an advisor run', async (t) => {
  const kit = await makeRunner(t, local({ behaviors: [writes('{"summary": 1}'), writes(VALID_AGENT_RESULT), writes(JSON.stringify({ action: 'retry', reason: 'x' }))] }));
  await kit.runner.run(kit.input());
  await kit.runner.run(kit.input({ promptId: 'lead-triage', variables: { incident: 'x' } })).catch(() => undefined);
  assert.ok(kit.agent.inputs.length >= 3);
  const promptIds = kit.agent.inputs.map((input) => input.unit.promptId);
  assert.ok(promptIds.includes('repair-result'), promptIds.join(','));
  assert.ok(promptIds.includes('lead-triage'), promptIds.join(','));
  for (const input of kit.agent.inputs) {
    assert.deepEqual(input.localModel, TARGET, input.unit.promptId);
    assert.equal(input.model, 'local-model-1', input.unit.promptId);
  }
});

test('TC-629 the model of a role wins in the order of AC-219.2, the word default does not stop the search', async (t) => {
  const kit = await makeRunner(t, local({ config: { roles: { developer: { model: 'm2' }, 'quality-engineer': { model: 'default' } } }, behaviors: [writes(VALID_AGENT_RESULT), writes(VALID_FINDINGS)] }));
  await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.deepEqual(kit.agent.inputs.map((input) => input.model), ['m2', 'local-model-1']);
});

test('TC-629 a model that the server does not serve is a mistake of the caller, not an agent failure', async (t) => {
  const kit = await makeRunner(t, local({ config: { roles: { developer: { model: 'opus' } } } }));
  await assert.rejects(kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } })), /The model opus of roles\.developer\.model is not served/);
  assert.equal(kit.agent.inputs.length, 0);
});

test('TC-629 without a local model no input has a target', async (t) => {
  const kit = await makeRunner(t, {});
  await kit.runner.run(kit.input());
  assert.equal('localModel' in (kit.agent.inputs[0] ?? {}), false);
});

test('TC-630 the cloud credentials are dropped, also when buildCredentials lists them, and the server key and NPM_TOKEN stay', async (t) => {
  const env = { ANTHROPIC_API_KEY: 'a', CLAUDE_CODE_OAUTH_TOKEN: 'c', NPM_TOKEN: 'n', SPLASH_API_KEY: 's' };
  const deps = { envAllow: { buildCredentials: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'NPM_TOKEN'], modelCredentials: ['SPLASH_API_KEY'] } };
  const kit = await makeRunner(t, local({ env, deps }));
  await kit.runner.run(kit.input());
  const seen = kit.agent.inputs[0]?.env ?? {};
  assert.equal(seen.SPLASH_API_KEY, 's');
  assert.equal(seen.NPM_TOKEN, 'n');
  assert.ok(!('ANTHROPIC_API_KEY' in seen));
  assert.ok(!('CLAUDE_CODE_OAUTH_TOKEN' in seen));
});

test('TC-630 on win32 the names in other case are dropped too', async (t) => {
  const env = { anthropic_api_key: 'a', Claude_Code_OAuth_Token: 'c', NPM_TOKEN: 'n' };
  const deps = { platform: 'win32' as const, envAllow: { buildCredentials: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'NPM_TOKEN'], modelCredentials: [] } };
  const kit = await makeRunner(t, local({ env, deps }));
  await kit.runner.run(kit.input());
  const seen = kit.agent.inputs[0]?.env ?? {};
  assert.equal(seen.NPM_TOKEN, 'n');
  assert.deepEqual(Object.keys(seen).filter((name) => /anthropic|claude/i.test(name)), []);
});

test('TC-630 a proxy of the build credentials gets the server host in NO_PROXY', async (t) => {
  const env = { HTTPS_PROXY: 'http://proxy.yourcompany.example:3128' };
  const deps = { envAllow: { buildCredentials: ['HTTPS_PROXY'], modelCredentials: [] } };
  const kit = await makeRunner(t, local({ env, deps }));
  await kit.runner.run(kit.input());
  assert.equal(kit.agent.inputs[0]?.env.NO_PROXY, '127.0.0.1,localhost,::1');
});

test('TC-632 a local run adds 0 to the cost, whatever the module reports', async (t) => {
  const kit = await makeRunner(t, local({ behaviors: [writes(VALID_AGENT_RESULT, { costUsd: 0.5 })] }));
  const result = await kit.runner.run(kit.input());
  assert.equal(result.costUsd, 0);
  const cloud = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT, { costUsd: 0.5 })] });
  assert.equal((await cloud.runner.run(cloud.input())).costUsd, 0.5);
});

test('TC-637 a local run writes its tokens to the agent-run-end event although its cost is 0', async (t) => {
  const kit = await makeRunner(t, local({ behaviors: [writes(VALID_AGENT_RESULT, { costUsd: 0, usage: { inputTokens: 900, outputTokens: 60 } })] }));
  const result = await kit.runner.run(kit.input());
  assert.equal(result.costUsd, 0);
  const end = (await kit.events()).find((event) => event.kind === 'agent-run-end');
  assert.deepEqual([end?.inputTokens, end?.outputTokens], [900, 60]);
});

test('TC-634 the agent-run event has the model and the provider and address, and no key', async (t) => {
  const kit = await makeRunner(t, local({ env: { SPLASH_API_KEY: 'secret-value' } }));
  await kit.runner.run(kit.input());
  const started = (await kit.events()).find((event) => event.kind === 'agent-run');
  assert.ok(started);
  assert.equal(started.model, 'local-model-1');
  assert.deepEqual(started.localModel, { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' });
  assert.ok(!JSON.stringify(started).includes('secret-value'));
  assert.ok(!JSON.stringify(started).includes('SPLASH_API_KEY'));
});

test('TC-634 a run without a local model has no localModel in the event', async (t) => {
  const kit = await makeRunner(t, {});
  await kit.runner.run(kit.input());
  assert.equal('localModel' in ((await kit.events()).find((event) => event.kind === 'agent-run') ?? {}), false);
});

test('TC-635 the read-only guard accepts the files below pi-agent and fails for another new file', async (t) => {
  const kit = await makeRunner(t, {});
  const runDir = join(kit.workDir, 'run');
  await mkdir(runDir, { recursive: true });
  const snapshot = await snapshotRun(runDir, undefined);
  await mkdir(join(runDir, 'pi-agent'));
  await writeFile(join(runDir, 'pi-agent', 'models.json'), '{}');
  await writeFile(join(runDir, 'notes.txt'), 'x');
  const report = await checkReadOnly(snapshot, runDir, undefined);
  assert.equal(report.ok, false);
  assert.deepEqual(report.violations, ['New file in the run directory: notes.txt']);
});

test('TC-640 mixed mode routes only listed roles locally, isolates credentials both ways, logs localModel only for local runs and counts cloud cost', async (t) => {
  const env = {
    ANTHROPIC_API_KEY: 'cloud-anthropic',
    CLAUDE_CODE_OAUTH_TOKEN: 'cloud-oauth',
    CLOUD_KEY: 'cloud-secret',
    SPLASH_API_KEY: 'local-secret',
    NPM_TOKEN: 'npm-secret',
    HTTPS_PROXY: 'http://proxy.yourcompany.example:3128',
  };
  const deps = {
    envAllow: { buildCredentials: ['NPM_TOKEN', 'HTTPS_PROXY', 'ANTHROPIC_API_KEY', 'SPLASH_API_KEY'], modelCredentials: ['CLOUD_KEY'] },
    local: { probe: PROBE, drop: ['CLOUD_KEY', ...DROP] },
  };
  const kit = await makeRunner(
    t,
    local({
      env,
      deps,
      config: {
        agent: { model: 'claude-sonnet-5.5' },
        localModel: { provider: 'splash', apiKeyEnv: 'SPLASH_API_KEY', roles: ['developer'] },
      },
      behaviors: [writes(VALID_AGENT_RESULT, { costUsd: 0.4 }), writes(VALID_FINDINGS, { costUsd: 0.25 })],
    }),
  );
  // developer (fix-gate) -> local
  const devResult = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' } }));
  // quality-engineer (review-spec) -> cloud
  const qeResult = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));

  assert.equal(devResult.costUsd, 0);
  assert.equal(qeResult.costUsd, 0.25);

  const [devInput, qeInput] = kit.agent.inputs;
  assert.ok(devInput !== undefined && qeInput !== undefined);

  assert.deepEqual(devInput.localModel, TARGET);
  assert.equal(devInput.model, 'local-model-1');
  assert.equal(devInput.env.SPLASH_API_KEY, 'local-secret');
  assert.equal(devInput.env.NPM_TOKEN, 'npm-secret');
  assert.equal(devInput.env.NO_PROXY, '127.0.0.1,localhost,::1');
  assert.ok(!('CLOUD_KEY' in devInput.env));
  assert.ok(!('ANTHROPIC_API_KEY' in devInput.env));
  assert.ok(!('CLAUDE_CODE_OAUTH_TOKEN' in devInput.env));

  assert.equal('localModel' in qeInput, false);
  assert.equal(qeInput.model, 'claude-sonnet-5.5');
  assert.equal(qeInput.env.CLOUD_KEY, 'cloud-secret');
  assert.equal(qeInput.env.NPM_TOKEN, 'npm-secret');
  assert.ok(!('SPLASH_API_KEY' in qeInput.env));
  assert.equal(qeInput.env.NO_PROXY, undefined);

  const starts = (await kit.events()).filter((event) => event.kind === 'agent-run');
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[0]?.localModel, { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' });
  assert.equal('localModel' in (starts[1] ?? {}), false);
});
