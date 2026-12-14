import { test } from 'node:test';
import assert from 'node:assert/strict';
import provider, { PiBlockSchema, refusedFlag } from '../src/index.ts';

const REFUSED = [
  '--approve', '-a', '--no-approve', '-na', '--extension', '-e', '--no-extensions', '-ne', '--no-mcp', '--agent-dir', '--api-key', '--provider', '--mode',
  '--print', '-p', '--tools', '-t', '--exclude-tools', '-xt', '--no-tools', '-nt', '--no-builtin-tools', '-nbt', '--skill', '--no-skills', '-ns',
  '--no-context-files', '-nc', '--continue', '-c', '--resume', '-r', '--session', '--session-id', '--session-dir', '--no-session', '--fork', '--offline',
];

test('TC-1325 each refused flag is a config error that names the flag', () => {
  for (const flag of REFUSED) {
    const result = PiBlockSchema.safeParse({ extraArgs: [flag] });
    assert.ok(!result.success, flag);
    assert.ok(result.error.issues.some((issue) => issue.message.includes(flag)), `no message names ${flag}`);
  }
});

test('TC-1325 the forms with a value are refused too', () => {
  for (const entry of ['--provider=openai', '--session-dir=/tmp/x', '-efoo', '-tread', '-pX', '-cX', '-rX', '-aX']) {
    assert.equal(PiBlockSchema.safeParse({ extraArgs: [entry] }).success, false, entry);
    assert.ok(refusedFlag(entry) !== undefined, entry);
  }
});

test('TC-1325 a harmless flag passes, and a pattern that is not a regular expression is an error', () => {
  assert.equal(PiBlockSchema.safeParse({ extraArgs: ['--verbose'] }).success, true);
  assert.equal(PiBlockSchema.safeParse({ extraArgs: ['--name', 'x', '-n', 'y'] }).success, true);
  assert.equal(PiBlockSchema.safeParse({ authPatterns: ['('] }).success, false);
  assert.equal(PiBlockSchema.safeParse({ transientPatterns: ['('] }).success, false);
  assert.equal(PiBlockSchema.safeParse({ authPatterns: ['please sign in'] }).success, true);
});

test('TC-1324 the tools key accepts read-only and edit-build and refuses web-research', () => {
  assert.equal(PiBlockSchema.safeParse({ tools: { 'read-only': ['read'] } }).success, true);
  assert.equal(PiBlockSchema.safeParse({ tools: { 'edit-build': ['read', 'bash'] } }).success, true);
  assert.equal(PiBlockSchema.safeParse({ tools: { 'web-research': ['read'] } }).success, false);
});

test('TC-1325 the block has the defaults, is strict and checks the variable name', () => {
  const parsed = provider.configSchema.parse({});
  assert.deepEqual(parsed, { pi: { command: 'pi', extraArgs: [] } });
  assert.equal(PiBlockSchema.safeParse({ unknown: 1 }).success, false);
  assert.equal(PiBlockSchema.safeParse({ authEnv: 'lower', provider: 'x' }).success, false);
  assert.equal(PiBlockSchema.safeParse({ authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' }).success, true);
});
