import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectOrchError } from '@railhand/core-testkit';
import { decideOutcome } from '../src/index.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

test('TC-1307 an error result with a 503 status is transient', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-503.jsonl', exitCode: 1 } });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'transient');
  assert.match(error.message, /503/);
});

test('TC-1307 a login problem in the result is permanent', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-auth.jsonl', exitCode: 1 } });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /agent login/);
});

test('TC-1307 a login problem on stderr without a result is permanent, a rate limit is transient', async (t) => {
  const login = await setupRun(t, { fake: { fixture: 'no-result.jsonl', exitCode: 1, stderr: 'Error: Not logged in' } });
  assert.equal((await expectOrchError(() => login.runner.run(login.input, NEVER))).kind, 'permanent');
  const limit = await setupRun(t, { fake: { fixture: 'no-result.jsonl', exitCode: 1, stderr: 'Rate limit reached, try later' } });
  assert.equal((await expectOrchError(() => limit.runner.run(limit.input, NEVER))).kind, 'transient');
});

test('TC-1307 an exit code 1 without a result event is crashed', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'no-result.jsonl', exitCode: 1, stderr: 'boom' } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'crashed');
  assert.match(outcome.message ?? '', /exit code 1: boom/);
  assert.equal(outcome.sessionId, 'c-1');
});

test('TC-1307 exit code 0 without a result event is failed', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'no-result.jsonl' } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'failed');
  assert.match(outcome.message ?? '', /without a result event/);
});

test('TC-1307 any other error result is failed with the text of the CLI', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-plain.jsonl', exitCode: 1 } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'failed');
  assert.match(outcome.message ?? '', /could not finish/);
});

test('TC-1307 a run that stalls, one that times out and one that is stopped have their own outcomes', async (t) => {
  const stalled = await setupRun(t, { fake: { hang: true }, input: { stallMs: 400, timeoutMs: 20000 } });
  assert.equal((await stalled.runner.run(stalled.input, NEVER)).status, 'stalled');
  const slow = await setupRun(t, { fake: { hang: true }, input: { stallMs: 20000, timeoutMs: 400 } });
  assert.equal((await slow.runner.run(slow.input, NEVER)).status, 'timeout');
  const stopped = await setupRun(t, { fake: { hang: true }, input: { stallMs: 20000, timeoutMs: 20000 } });
  const controller = new AbortController();
  setTimeout(() => {
    controller.abort();
  }, 400);
  assert.equal((await stopped.runner.run(stopped.input, controller.signal)).status, 'failed');
});

test('TC-1307 decideOutcome handles a result with a non-zero exit code and an empty error text', () => {
  const summary = { hasResult: true, isError: false, toolCalls: 0, badLines: 0 };
  const crashed = decideOutcome({ summary, exitCode: 2, timedOut: false, aborted: false });
  assert.ok('outcome' in crashed && crashed.outcome.status === 'crashed');
  const empty = decideOutcome({ summary: { ...summary, isError: true }, exitCode: 1, timedOut: false, aborted: false });
  assert.ok('outcome' in empty && empty.outcome.message === 'error: no text');
});
