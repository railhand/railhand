import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStream, PiStreamParser } from '../src/index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function fixture(name: string): string[] {
  return readFileSync(join(HERE, 'fixtures', '1.10.0', name), 'utf8').split('\n').filter((line) => line !== '');
}

test('TC-1329 the cloud fixture gives the session, 3 turns and the cost of the assistant messages', () => {
  const summary = parseStream(fixture('success-cloud.jsonl'));
  assert.equal(summary.sessionId, '00000000-0000-7000-8000-000000000001');
  assert.equal(summary.turns, 3);
  assert.equal(summary.turnStarts, 3);
  assert.equal(summary.costUsd, 0.0063922);
  assert.equal(summary.assistantMessages, 3);
  assert.equal(summary.lastStopReason, 'stop');
  assert.equal(summary.agentEnd, true);
  assert.equal(summary.settledAborted, false);
});

test('TC-1329 the recorded local fixtures give a completed run and an error run', () => {
  const ok = parseStream(fixture('success-local.jsonl'));
  assert.equal(ok.turns, 1);
  assert.equal(ok.costUsd, 0);
  assert.equal(ok.lastStopReason, 'stop');
  assert.equal(ok.agentEnd, true);
  const bad = parseStream(fixture('error-local.jsonl'));
  assert.equal(bad.lastStopReason, 'error');
  assert.match(bad.errorMessage ?? '', /^404: /);
  assert.equal(bad.agentEnd, true);
});

test('TC-1329 a line with U+2028 is one event, and a line that is not JSON is ignored', () => {
  const parser = new PiStreamParser();
  parser.push(JSON.stringify({ type: 'session', id: 's-9', note: `a\u2028b` }));
  parser.push('not json');
  parser.push('');
  parser.push('[1,2]');
  parser.push(JSON.stringify({ type: 'turn_end' }));
  const summary = parser.summary();
  assert.equal(summary.sessionId, 's-9');
  assert.equal(summary.turns, 1);
});

test('TC-1329 the last stopReason and errorMessage, the final error of a retry and the aborted flag are kept', () => {
  const parser = new PiStreamParser();
  const message = (stopReason: string, errorMessage?: string): string => JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason, ...(errorMessage === undefined ? {} : { errorMessage }), usage: { cost: { total: 0.5 } } } });
  parser.push(message('error', 'HTTP 429 rate limit'));
  parser.push(JSON.stringify({ type: 'auto_retry_end', success: false, finalError: 'gave up' }));
  parser.push(JSON.stringify({ type: 'message_end', message: { role: 'user', usage: { cost: { total: 9 } } } }));
  parser.push(JSON.stringify({ type: 'agent_settled', aborted: true }));
  const summary = parser.summary();
  assert.equal(summary.lastStopReason, 'error');
  assert.equal(summary.errorMessage, 'HTTP 429 rate limit');
  assert.equal(summary.finalError, 'gave up');
  assert.equal(summary.costUsd, 0.5);
  assert.equal(summary.settledAborted, true);
  assert.equal(summary.agentEnd, false);
});

test('TC-1329 an auto retry that succeeded is no final error, and a later message clears the error text', () => {
  const parser = new PiStreamParser();
  parser.push(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: 'HTTP 500' } }));
  parser.push(JSON.stringify({ type: 'auto_retry_end', success: true }));
  parser.push(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } }));
  const summary = parser.summary();
  assert.equal(summary.finalError, undefined);
  assert.equal(summary.errorMessage, undefined);
  assert.equal(summary.lastStopReason, 'stop');
});

test('TC-1377 a call without an end event ends with agent_end', () => {
  const parser = new PiStreamParser();
  parser.push(JSON.stringify({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash' }));
  assert.equal(parser.toolRunning(), true);
  parser.push(JSON.stringify({ type: 'agent_end', messages: [] }));
  assert.equal(parser.toolRunning(), false);
});
