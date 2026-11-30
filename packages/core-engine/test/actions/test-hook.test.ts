import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { KILL_EXIT_CODE, KILL_VARIABLE, killAfterWrite, resetKillHook, writesSoFar } from '../../src/actions/test-hook.ts';

beforeEach(() => {
  resetKillHook();
});

function run(env: NodeJS.ProcessEnv, actions: { kind: string; idempotencyKey?: unknown }[]): number[] {
  const codes: number[] = [];
  for (const action of actions) killAfterWrite(action, { env, exit: (code) => codes.push(code) });
  return codes;
}

const write = { kind: 'post-message', idempotencyKey: 'railhand:TASK-1:message-1' };
const instant = { kind: 'log' };

test('the kill hook does nothing without the variable', () => {
  assert.deepEqual(run({}, [write, write, write]), []);
  assert.equal(writesSoFar(), 0);
});

test('the kill hook exits with 137 right after the n-th action with an idempotency key', () => {
  const codes = run({ [KILL_VARIABLE]: '2' }, [write, instant, write, instant]);
  assert.deepEqual(codes, [KILL_EXIT_CODE]);
  assert.equal(writesSoFar(), 2);
});

test('the kill hook ignores a value that is not a positive whole number', () => {
  for (const value of ['', '0', '-1', 'abc', '1.5']) {
    resetKillHook();
    assert.deepEqual(run({ [KILL_VARIABLE]: value }, [write, write]), [], value);
  }
});

test('the kill hook does not count an empty or a non-text idempotency key', () => {
  assert.deepEqual(run({ [KILL_VARIABLE]: '1' }, [{ kind: 'x', idempotencyKey: '' }, { kind: 'x', idempotencyKey: 3 }]), []);
});
