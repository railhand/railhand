import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentRunInput } from '@railhand/core-api';
import { buildAgentRunInput } from '@railhand/core-testkit';
import { buildArgs, skillsEnv } from '../src/index.ts';

const RUN_DIR = '/work/run-1';

function input(overrides: Partial<AgentRunInput> = {}): AgentRunInput {
  return buildAgentRunInput({ ...{ runDir: RUN_DIR, cwd: '/work/checkout' }, ...overrides });
}

test('TC-1308 an edit-build run has the short prompt, add-dir, json output, no-ask-user and allow-all-tools', () => {
  const args = buildArgs(input({ toolProfile: 'edit-build' }), {});
  assert.deepEqual(args, [
    '-p', `Read ${RUN_DIR}/prompt.md and follow the instructions in it.`,
    '--add-dir', RUN_DIR,
    '--output-format', 'json',
    '--no-ask-user',
    '--max-ai-credits', '100',
    '--usage-output-file', `${RUN_DIR}/copilot-usage.json`,
    '--disable-builtin-mcps',
    '--excluded-tools=lsp,task,run_dynamic_workflow,dynamic_workflows_manage,lexical_code_search,semantic_code_search,session_store_sql',
    '--sync-session=off',
    '--allow-all-tools',
  ]);
});

test('TC-1308 a read-only run denies shell and allows only the write tool for result.json', () => {
  const args = buildArgs(input({ toolProfile: 'read-only' }), {});
  assert.ok(args.includes('--no-ask-user'));
  assert.ok(!args.includes('--allow-all-tools'));
  const deny = args.indexOf('--deny-tool');
  assert.equal(args[deny + 1], 'shell');
  const allow = args.indexOf('--allow-tool');
  assert.equal(args[allow + 1], 'write');
  assert.ok(!args.includes('url'));
});

test('TC-1308 a web-research run denies shell and also allows url', () => {
  const args = buildArgs(input({ toolProfile: 'web-research' }), {});
  assert.equal(args[args.indexOf('--deny-tool') + 1], 'shell');
  const allowed = args.flatMap((arg, index) => (arg === '--allow-tool' ? [args[index + 1]] : []));
  assert.deepEqual(allowed, ['write', 'url']);
});

test('TC-1308 the model is passed when set, no run has --resume or a turn limit, extraArgs go last', () => {
  const args = buildArgs(input({ toolProfile: 'edit-build', model: 'gpt-5.4', maxCostUsd: 3, maxTurns: 9 }), { extraArgs: ['--log-level', 'debug'] });
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-5.4');
  assert.deepEqual(args.slice(-2), ['--log-level', 'debug']);
  for (const forbidden of ['--resume', '--max-turns', '--max-budget-usd', '--bare', '-s', '--silent']) assert.ok(!args.includes(forbidden), forbidden);
  assert.ok(!buildArgs(input({ model: '' }), {}).includes('--model'));
});

test('TC-1308 a trailing slash in runDir does not double the slash and COPILOT_SKILLS_DIRS points to <runDir>/skills', () => {
  const args = buildArgs(input({ runDir: `${RUN_DIR}/` }), {});
  assert.equal(args[1], `Read ${RUN_DIR}/prompt.md and follow the instructions in it.`);
  assert.deepEqual(skillsEnv(`${RUN_DIR}/`), { COPILOT_SKILLS_DIRS: `${RUN_DIR}/skills` });
});

test('TC-1314 the effort goes to --reasoning-effort after the model, and it is left out when it is not set', () => {
  const args = buildArgs(input({ toolProfile: 'edit-build', model: 'gpt-5', effort: 'xhigh' }), {});
  const at = args.indexOf('--model');
  assert.deepEqual(args.slice(at, at + 4), ['--model', 'gpt-5', '--reasoning-effort', 'xhigh']);
  assert.ok(!buildArgs(input({ model: 'm' }), {}).includes('--reasoning-effort'));
  assert.deepEqual(buildArgs(input({ effort: 'none' }), { extraArgs: ['--foo'] }).slice(-3), ['--reasoning-effort', 'none', '--foo']);
});

test('TC-1317 the credit limit is the cost limit in credits, at least 30, and the usage file is in the run folder', () => {
  const limitOf = (maxCostUsd: number): string | undefined => {
    const args = buildArgs(input({ maxCostUsd }), {});
    return args[args.indexOf('--max-ai-credits') + 1];
  };
  assert.equal(limitOf(10), '1000');
  assert.equal(limitOf(1), '100');
  assert.equal(limitOf(0.2), '30');
  assert.equal(limitOf(0.304), '31');
  const args = buildArgs(input(), {});
  assert.equal(args[args.indexOf('--usage-output-file') + 1], `${RUN_DIR}/copilot-usage.json`);
});

test('TC-1345 every profile, also with replaced flags, turns off the built-in MCP servers and the tools that can start a program of the checkout or reach the account', () => {
  const excluded = '--excluded-tools=lsp,task,run_dynamic_workflow,dynamic_workflows_manage,lexical_code_search,semantic_code_search,session_store_sql';
  for (const toolProfile of ['read-only', 'edit-build', 'web-research'] as const) {
    for (const args of [buildArgs(input({ toolProfile }), {}), buildArgs(input({ toolProfile }), { toolFlags: { [toolProfile]: [] }, extraArgs: ['--extra'] })]) {
      assert.ok(args.includes('--disable-builtin-mcps'), toolProfile);
      assert.ok(args.includes(excluded), toolProfile);
      assert.ok(args.includes('--sync-session=off'), toolProfile);
      assert.ok(!args.includes('--trust-folder'), toolProfile);
    }
  }
});

test('TC-1347 only a review request turns off the custom instructions', () => {
  assert.ok(buildArgs(input({ untrustedCheckout: true }), {}).includes('--no-custom-instructions'));
  assert.ok(!buildArgs(input(), {}).includes('--no-custom-instructions'));
});
