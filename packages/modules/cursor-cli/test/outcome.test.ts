import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectOrchError } from '@railhand/core-testkit';
import { decideOutcome, parseStream } from '../src/index.ts';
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

/** The kind of the error or the status of the outcome, and the HTTP status of the error details. */
function mapped(done: Parameters<typeof decideOutcome>[0]): [string, unknown] {
  const decision = decideOutcome(done);
  return 'error' in decision ? [`error:${decision.error.kind}`, decision.error.details.status] : [decision.outcome.status, undefined];
}

/** An exit code 1 without a result event, with this text on stderr. */
function onStderr(text: string): [string, unknown] {
  return mapped({ summary: parseStream([]), exitCode: 1, timedOut: false, aborted: false, lastErrorLine: text });
}

/** A result event with `is_error` and this text. */
function inResult(text: string): [string, unknown] {
  return mapped({ summary: parseStream([JSON.stringify({ type: 'result', is_error: true, result: text })]), exitCode: 1, timedOut: false, aborted: false });
}

test('TC-1307 a status 429 or 503 on stderr is transient and 401 is permanent, as in a result event', () => {
  const cases: [string, string, number][] = [
    ['Error: Request failed with status code 429', 'error:transient', 429],
    ['Error: HTTP 503 Service Unavailable', 'error:transient', 503],
    ['API Error: 502 Bad Gateway', 'error:transient', 502],
    ['Error: request failed with status 401', 'error:permanent', 401],
    ['Error: 403 Forbidden', 'error:permanent', 403],
  ];
  for (const [text, kind, status] of cases) {
    assert.deepEqual(onStderr(text), [kind, status], text);
    assert.deepEqual(inResult(text), [kind, status], text);
  }
});

test('TC-1307 a number that is not named as an HTTP status does not count as one', () => {
  for (const text of ['Error in line 512 of the file', 'The error log has 503 lines', 'The status of the 500 files is unknown']) {
    assert.deepEqual(inResult(text), ['failed', undefined], text);
    assert.deepEqual(onStderr(text), ['crashed', undefined], text);
  }
});

test('TC-1307 a network error is transient, on stderr and in a result event', () => {
  for (const text of [
    'TypeError: fetch failed',
    'Error: connect ECONNREFUSED 127.0.0.1:1',
    'Error: getaddrinfo ENOTFOUND api.yourcompany.example',
    'Error: getaddrinfo EAI_AGAIN api.yourcompany.example',
    'Error: socket hang up',
    'terminated: other side closed (UND_ERR_SOCKET)',
  ]) {
    assert.deepEqual(onStderr(text), ['error:transient', undefined], text);
    assert.deepEqual(inResult(text), ['error:transient', undefined], text);
  }
});
