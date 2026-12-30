import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideOutcome, type Finished, type PiStreamSummary } from '../src/index.ts';

function summary(overrides: Partial<PiStreamSummary> = {}): PiStreamSummary {
  return { turns: 2, turnStarts: 2, costUsd: 0.04, assistantMessages: 2, agentEnd: true, lastStopReason: 'stop', sessionId: 's-1', ...overrides };
}

function facts(overrides: Partial<Finished> = {}): Finished {
  return { summary: summary(), exitCode: 0, timedOut: false, stalled: false, aborted: false, local: false, ...overrides };
}

function status(done: Finished): string {
  const decision = decideOutcome(done);
  return 'error' in decision ? `error:${decision.error.kind}` : decision.outcome.status;
}

test('TC-1330 the first rule that matches wins: timeout, stall, limits, abort', () => {
  assert.equal(status(facts({ timedOut: true, stalled: true })), 'timeout');
  assert.equal(status(facts({ stalled: true })), 'stalled');
  assert.equal(status(facts({ stalled: true, summary: summary({ settledAborted: true }) })), 'stalled');
  assert.equal(status(facts({ aborted: true })), 'crashed');
  assert.equal(status(facts({ summary: summary({ settledAborted: true }) })), 'crashed');
  const turns = decideOutcome(facts({ limit: { kind: 'turns', maxTurns: 2 } }));
  assert.ok('outcome' in turns && turns.outcome.status === 'crashed' && turns.outcome.message === 'Reached maximum number of turns (2)');
  const cost = decideOutcome(facts({ limit: { kind: 'cost', maxCostUsd: 0.05 }, summary: summary({ costUsd: 0.06 }) }));
  assert.ok('outcome' in cost && cost.outcome.status === 'crashed' && cost.outcome.message === 'Reached the cost limit of 0.05 USD' && cost.outcome.costUsd === 0.06);
});

test('TC-1330 exit code 0 with agent_end and an assistant message that did not fail is completed, with session, turns and cost', () => {
  const decision = decideOutcome(facts());
  assert.ok('outcome' in decision);
  assert.deepEqual(decision.outcome, { status: 'completed', sessionId: 's-1', turns: 2, costUsd: 0.04 });
});

test('TC-1330 exit code 0 with agent_end and no assistant message is failed', () => {
  assert.equal(status(facts({ summary: summary({ assistantMessages: 0 }) })), 'failed');
});

test('TC-1330 an error text with 429 or 5xx is transient, with 401 or 403 permanent, and details.costUsd is set', () => {
  const rate = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', errorMessage: 'HTTP 429 rate limit' }) }));
  assert.ok('error' in rate && rate.error.kind === 'transient' && rate.error.details.costUsd === 0.04);
  const server = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', errorMessage: '503: overloaded' }) }));
  assert.ok('error' in server && server.error.kind === 'transient');
  const login = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', errorMessage: '401 Unauthorized' }) }));
  assert.ok('error' in login && login.error.kind === 'permanent');
  const forbidden = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', finalError: 'status 403' }) }));
  assert.ok('error' in forbidden && forbidden.error.kind === 'permanent');
});

test('TC-1330 the error text is the message, then the final error, then the last stderr lines', () => {
  const stderr = decideOutcome(facts({ exitCode: 1, summary: summary({ agentEnd: false }), lastErrorLine: 'HTTP 502 bad gateway' }));
  assert.ok('error' in stderr && stderr.error.kind === 'transient');
  const final = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', finalError: 'HTTP 500' }), lastErrorLine: '401' }));
  assert.ok('error' in final && final.error.kind === 'transient');
});

test('TC-1330 another error is failed with agent_end and crashed without it, and never waiting-for-input', () => {
  assert.equal(status(facts({ summary: summary({ lastStopReason: 'error', errorMessage: 'tool failed' }) })), 'failed');
  assert.equal(status(facts({ exitCode: 1, summary: summary({ agentEnd: false }) })), 'crashed');
  assert.equal(status(facts({ summary: summary({ lastStopReason: 'aborted' }) })), 'failed');
});

test('TC-1330 the patterns of the config add texts for the transient and the login rule', () => {
  const rules = { authPatterns: [/please sign in/i], transientPatterns: [/service is busy/i] };
  const busy = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', errorMessage: 'The service is busy' }) }), rules);
  assert.ok('error' in busy && busy.error.kind === 'transient');
  const login = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', errorMessage: 'Please sign in' }) }), rules);
  assert.ok('error' in login && login.error.kind === 'permanent');
});

test('TC-1332 a local run reports cost 0 in the outcome and in the error details', () => {
  const done = decideOutcome(facts({ local: true }));
  assert.ok('outcome' in done && done.outcome.costUsd === 0);
  const failed = decideOutcome(facts({ local: true, summary: summary({ lastStopReason: 'error', errorMessage: 'HTTP 429 rate limit', costUsd: 0.02 }) }));
  assert.ok('error' in failed && failed.error.kind === 'transient' && failed.error.details.costUsd === 0);
});

// The core makes all units of the module wait after an HTTP 429, and it reads the status from `details.status` (AC-702.7).
test('TC-1330 a 429 error has details.status 429, and another transient error has no status', () => {
  const statusOf = (errorMessage: string): unknown => {
    const decision = decideOutcome(facts({ summary: summary({ lastStopReason: 'error', errorMessage }) }));
    assert.ok('error' in decision && decision.error.kind === 'transient', errorMessage);
    return decision.error.details.status;
  };
  assert.equal(statusOf('429: {"type":"rate_limit_error"}'), 429);
  assert.equal(statusOf('HTTP 429 rate limit'), 429);
  assert.equal(statusOf('503: {"type":"overloaded_error"}'), undefined);
  assert.equal(statusOf('connect ECONNREFUSED 127.0.0.1:429'), undefined);
  assert.equal(statusOf('503: the request used 429 tokens'), undefined);
});
