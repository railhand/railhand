import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectOrchError } from '@railhand/core-testkit';
import { decideOutcome, type Finished, type PiStreamSummary } from '../src/index.ts';
import { NEVER, setupRun, TARGET } from './helpers/setup.ts';

// The files `error-connection-*.jsonl` and `error-503-local.jsonl` were recorded with `pi` 1.10.0 on 2026-12-15 against a
// closed port on 127.0.0.1 and against small throwaway HTTP servers on 127.0.0.1 that answer 503 or close the socket.
// `pi` retried 3 times, wrote nothing to stderr and ended with exit code 0.
const LOCAL = { localModel: TARGET, model: 'local-model-1' };

const CONNECTION_FIXTURES = ['error-connection-refused.jsonl', 'error-connection-reset.jsonl', 'error-connection-lost.jsonl'];

function summary(overrides: Partial<PiStreamSummary> = {}): PiStreamSummary {
  return { turns: 1, turnStarts: 1, costUsd: 0.04, assistantMessages: 1, agentEnd: true, lastStopReason: 'error', sessionId: 's-1', ...overrides };
}

function facts(errorMessage: string, overrides: Partial<Finished> = {}): Finished {
  return { summary: summary({ errorMessage }), exitCode: 0, timedOut: false, stalled: false, aborted: false, local: false, ...overrides };
}

test('TC-1342 each recorded connection error and the recorded 503 of a local run are transient with details.costUsd 0', async (t) => {
  for (const name of [...CONNECTION_FIXTURES, 'error-503-local.jsonl']) {
    const setup = await setupRun(t, { fake: { fixture: name } });
    const error = await expectOrchError(() => setup.runner.run({ ...setup.input, ...LOCAL }, NEVER));
    assert.equal(error.kind, 'transient', name);
    assert.equal(error.details?.costUsd, 0, name);
  }
});

test('TC-1342 the same recorded connection errors of a cloud run are transient too', async (t) => {
  for (const name of CONNECTION_FIXTURES) {
    const setup = await setupRun(t, { fake: { fixture: name } });
    const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
    assert.equal(error.kind, 'transient', name);
  }
});

test('TC-1342 other texts for a stopped or restarting server are transient, also from the final error or the last stderr line', () => {
  for (const text of [
    'Connection error.: connect ECONNREFUSED 127.0.0.1:8000',
    'Connection error.: getaddrinfo ENOTFOUND gateway.yourcompany.example',
    'Connection error.: read ECONNRESET',
    'Connection error.: connect ETIMEDOUT 127.0.0.1:8000',
    'Connection error.: getaddrinfo EAI_AGAIN gateway.yourcompany.example',
    'terminated: other side closed (UND_ERR_SOCKET)',
    'Connection error.: Headers Timeout Error (UND_ERR_HEADERS_TIMEOUT)',
    'fetch failed',
    'socket hang up',
    'Unable to connect to the server',
    'Request timed out.',
  ]) {
    const message = decideOutcome(facts(text));
    assert.ok('error' in message && message.error.kind === 'transient', text);
    const final = decideOutcome({ ...facts(''), summary: summary({ finalError: text }) });
    assert.ok('error' in final && final.error.kind === 'transient', `final: ${text}`);
    const stderr = decideOutcome({ ...facts(''), exitCode: 1, summary: summary({ agentEnd: false }), lastErrorLine: text });
    assert.ok('error' in stderr && stderr.error.kind === 'transient', `stderr: ${text}`);
  }
});

test('TC-1342 a local connection error keeps cost 0 in the error details', () => {
  const decision = decideOutcome(facts('Connection error.: connect ECONNREFUSED 127.0.0.1:8000', { local: true, summary: summary({ errorMessage: 'Connection error.: connect ECONNREFUSED 127.0.0.1:8000', costUsd: 0.02 }) }));
  assert.ok('error' in decision && decision.error.kind === 'transient' && decision.error.details.costUsd === 0);
});

test('TC-1342 a wrong model name (404), a tool error and a login error are not transient', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: 'error-local.jsonl' } });
  const outcome = await setup.runner.run({ ...setup.input, ...LOCAL }, NEVER);
  assert.equal(outcome.status, 'failed');
  const tool = decideOutcome(facts('tool failed'));
  assert.ok('outcome' in tool && tool.outcome.status === 'failed');
  const login = decideOutcome(facts('401 Unauthorized'));
  assert.ok('error' in login && login.error.kind === 'permanent');
});
