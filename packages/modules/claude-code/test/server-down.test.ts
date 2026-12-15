import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LocalModelTarget } from '@railhand/core-api';
import { expectOrchError } from '@railhand/core-testkit';
import { decideOutcome, type Finished } from '../src/outcome.ts';
import { parseStream } from '../src/stream.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// The files below were recorded with the real CLI 2.1.346 on 2026-12-15 against a closed port on 127.0.0.1 and
// against small throwaway HTTP servers on 127.0.0.1 that answer 503 or close the socket. The CLI ended with exit code 1.
const REAL = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', '2.1.346');

const TARGET: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 40960,
  maxOutputTokens: 32768,
  inputModalities: ['text'],
  laterSystem: true,
};

const CONNECTION_FIXTURES = [
  'api-error-connection-refused.jsonl',
  'api-error-connection-dropped.jsonl',
  'api-error-connection-lost.jsonl',
  'api-error-dns.jsonl',
  'api-error-timeout.jsonl',
];

async function lines(name: string): Promise<string[]> {
  return (await readFile(join(REAL, name), 'utf8')).split('\n').filter((line) => line !== '');
}

function errorRun(text: string, exitCode: number, status?: number): Finished {
  const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: true, num_turns: 1, result: text, session_id: 's-1', total_cost_usd: 0, ...(status === undefined ? {} : { api_error_status: status }) });
  return { summary: parseStream([result]), exitCode, timedOut: false, aborted: false, expectedSkills: [] };
}

test('TC-1341 the recorded connection errors have no HTTP status, and the recorded 503 has one', async () => {
  for (const name of CONNECTION_FIXTURES) {
    const summary = parseStream(await lines(name));
    assert.equal(summary.isError, true, name);
    assert.equal(summary.apiStatus, undefined, name);
  }
  const overloaded = parseStream(await lines('api-error-503-local.jsonl'));
  assert.equal(overloaded.apiStatus, 503);
  assert.match(overloaded.resultText ?? '', /^API Error: 503/);
});

test('TC-1341 each recorded connection error of a cloud run is a transient error with the text of the CLI', async (t) => {
  for (const name of CONNECTION_FIXTURES) {
    const setup = await setupRun(t, { fake: { fixture: join(REAL, name), exitCode: 1 } });
    const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
    assert.equal(error.kind, 'transient', name);
    assert.match(error.message, /Claude Code API error/, name);
  }
});

test('TC-1341 each recorded connection error and the recorded 503 of a local run are transient with details.costUsd 0', async (t) => {
  for (const name of [...CONNECTION_FIXTURES, 'api-error-503-local.jsonl']) {
    const setup = await setupRun(t, { fake: { fixture: join(REAL, name), exitCode: 1 } });
    const input = { ...setup.input, model: 'local-model-1', localModel: TARGET };
    const error = await expectOrchError(() => setup.runner.run(input, NEVER));
    assert.equal(error.kind, 'transient', name);
    assert.equal(error.details?.costUsd, 0, name);
  }
});

test('TC-1341 other texts of the CLI for a stopped or restarting server are transient too', () => {
  for (const text of [
    'API Error: Unable to connect to API (ConnectionRefused)',
    'API Error: fetch failed',
    'API Error: socket hang up',
    'API Error: read ECONNRESET',
    'API Error: connect ETIMEDOUT 127.0.0.1:8000',
    'API Error: getaddrinfo EAI_AGAIN gateway.yourcompany.example',
  ]) {
    const decision = decideOutcome(errorRun(text, 1), { authPatterns: [], transientPatterns: [] });
    assert.ok('error' in decision && decision.error.kind === 'transient', text);
  }
});

test('TC-1341 the status 429 of the recorded form and a 504 stay transient, and a plain error text stays crashed', () => {
  const rate = decideOutcome(errorRun('API Error: Request rejected (429) · fake 429', 1, 429));
  assert.ok('error' in rate && rate.error.kind === 'transient');
  const timeout = decideOutcome(errorRun('API Error: 504 fake 504', 1, 504));
  assert.ok('error' in timeout && timeout.error.kind === 'transient');
  for (const text of ['the build failed with exit code 1', 'tool Bash failed: no such file', 'model not found']) {
    const plain = decideOutcome(errorRun(text, 1));
    assert.ok('outcome' in plain && plain.outcome.status === 'crashed', text);
  }
});

test('TC-1341 a login problem is still permanent', () => {
  const decision = decideOutcome(errorRun('Invalid API key · Please run /login', 1, 401));
  assert.ok('error' in decision && decision.error.kind === 'permanent');
});
