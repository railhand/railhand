import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentRunInput } from '@railhand/core-api';
import { buildAgentRunInput } from '@railhand/core-testkit';
import { buildArgs, processCwd, toolPathRule } from '../src/index.ts';

const RUN_DIR = '/work/run';

function input(overrides: Partial<AgentRunInput> = {}): AgentRunInput {
  return buildAgentRunInput({ runDir: RUN_DIR, cwd: '/work/checkout', ...overrides });
}

test('TC-1301 read-only call has the exact flags, the result.json write rule and no --bare', () => {
  const args = buildArgs(input({ model: 'm', resumeSessionId: 'sess-9', maxTurns: 7, maxCostUsd: 2.5 }), {});
  assert.deepEqual(args, [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--setting-sources', 'project',
    '--strict-mcp-config',
    '--max-turns', '7',
    '--max-budget-usd', '2.5',
    '--permission-mode', 'dontAsk',
    '--allowedTools', 'Read,Grep,Glob,Edit(//work/run/result.json)',
    '--add-dir', RUN_DIR,
    '--settings', '/work/run/claude-settings.json',
    '--model', 'm',
    '--resume', 'sess-9',
  ]);
  assert.ok(!args.includes('--bare'));
});

test('a run in an untrusted checkout keeps project sources, adds the checkout as --add-dir, and uses runDir as cwd', () => {
  const run = input({ untrustedCheckout: true });
  const args = buildArgs(run, {});
  assert.deepEqual(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 2), ['--setting-sources', 'project']);
  assert.deepEqual(args.slice(args.indexOf('--add-dir'), args.indexOf('--add-dir') + 4), ['--add-dir', RUN_DIR, '--add-dir', '/work/checkout']);
  assert.equal(processCwd(run), RUN_DIR);
  assert.ok(args.includes('--strict-mcp-config'));
  assert.equal(args[args.indexOf('--settings') + 1], '/work/run/claude-settings.json');
  assert.ok(!args.includes('--bare'));
});

test('a run with untrustedCheckout false or not set loads the project settings and keeps checkout as cwd', () => {
  for (const run of [input({ untrustedCheckout: false }), input()]) {
    const args = buildArgs(run, {});
    assert.deepEqual(args.slice(args.indexOf('--setting-sources'), args.indexOf('--setting-sources') + 2), ['--setting-sources', 'project']);
    assert.deepEqual(args.slice(args.indexOf('--add-dir'), args.indexOf('--settings')), ['--add-dir', RUN_DIR]);
    assert.equal(processCwd(run), '/work/checkout');
  }
});

test('TC-1301 model and resume flags are left out when not set', () => {
  const args = buildArgs(input(), {});
  assert.ok(!args.includes('--model'));
  assert.ok(!args.includes('--resume'));
});

test('TC-1301 edit-build and web-research profiles have their own tool lists', () => {
  const edit = buildArgs(input({ toolProfile: 'edit-build' }), {});
  assert.equal(edit[edit.indexOf('--allowedTools') + 1], 'Read,Grep,Glob,Edit,Write,Bash');
  const web = buildArgs(input({ toolProfile: 'web-research' }), {});
  assert.equal(web[web.indexOf('--allowedTools') + 1], 'Read,WebSearch,WebFetch,Edit(//work/run/result.json)');
});

test('TC-1301 a wrapper can replace the tools of one profile and add extra arguments', () => {
  const args = buildArgs(input({ toolProfile: 'edit-build' }), { allowedTools: { 'edit-build': ['Read', 'Bash(npm test)'] }, extraArgs: ['--foo', 'bar'] });
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'Read,Bash(npm test)');
  assert.deepEqual(args.slice(-2), ['--foo', 'bar']);
  const readOnly = buildArgs(input(), { allowedTools: { 'edit-build': ['Read'] } });
  assert.equal(readOnly[readOnly.indexOf('--allowedTools') + 1], 'Read,Grep,Glob,Edit(//work/run/result.json)');
});

test('TC-1301 the path rule uses Edit(//path) so the Write tool is allowed for that file only', () => {
  assert.equal(toolPathRule('/work/run/result.json'), 'Edit(//work/run/result.json)');
  assert.equal(toolPathRule('C:\\Users\\jdoe\\run\\result.json'), 'Edit(//c/Users/jdoe/run/result.json)');
});
test('TC-1313 the effort goes to --effort right after the model, and it is left out when it is not set', () => {
  const args = buildArgs(input({ model: 'sonnet[1m]', effort: 'high' }), {});
  const at = args.indexOf('--model');
  assert.deepEqual(args.slice(at, at + 4), ['--model', 'sonnet[1m]', '--effort', 'high']);
  assert.ok(!buildArgs(input({ model: 'm' }), {}).includes('--effort'));
  assert.deepEqual(buildArgs(input({ effort: 'max' }), {}).slice(-2), ['--effort', 'max']);
  assert.deepEqual(buildArgs(input({ effort: 'low', resumeSessionId: 's1' }), { extraArgs: ['--foo'] }).slice(-5), ['--effort', 'low', '--resume', 's1', '--foo']);
});
