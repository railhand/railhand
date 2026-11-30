import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentRunInput } from '@railhand/core-api';
import { buildAgentRunInput } from '@railhand/core-testkit';
import { buildArgs } from '../src/index.ts';

function input(overrides: Partial<AgentRunInput> = {}): AgentRunInput {
  return buildAgentRunInput({ runDir: '/work/run', cwd: '/work/checkout', ...overrides });
}

test('TC-1307 the call has -p, stream-json and --force, and no model or resume flag by default', () => {
  assert.deepEqual(buildArgs(input()), ['-p', '--output-format', 'stream-json', '--force']);
});

test('TC-1307 model and resume flags are added when set', () => {
  const args = buildArgs(input({ model: 'sonnet-4', resumeSessionId: 'c-9' }));
  assert.deepEqual(args, ['-p', '--output-format', 'stream-json', '--force', '--model', 'sonnet-4', '--resume', 'c-9']);
});

test('TC-1307 an empty model is left out and extra arguments come last', () => {
  const args = buildArgs(input({ model: '' }), { extraArgs: ['--foo'] });
  assert.ok(!args.includes('--model'));
  assert.equal(args.at(-1), '--foo');
});

test('TC-1307 the tool profile and the limits do not change the arguments, the read-only guard protects read-only runs', () => {
  const edit = buildArgs(input({ toolProfile: 'edit-build', maxTurns: 3, maxCostUsd: 9 }));
  const readOnly = buildArgs(input({ toolProfile: 'read-only', maxTurns: 99, maxCostUsd: 1 }));
  assert.deepEqual(edit, readOnly);
  assert.ok(edit.includes('--force'));
  assert.ok(!edit.some((arg) => arg.includes('max-turns') || arg.includes('budget')));
});
