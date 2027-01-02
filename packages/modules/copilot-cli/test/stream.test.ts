import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStream, StreamParser } from '../src/index.ts';
import { FIXTURES } from './helpers/fake-copilot.ts';

function lines(name: string): string[] {
  return readFileSync(join(FIXTURES, name), 'utf8').split('\n').filter((line) => line !== '');
}

const EXPECTED = JSON.parse(readFileSync(join(FIXTURES, 'expected.json'), 'utf8')) as Record<string, unknown>;

test('TC-1308 the JSON lines of success.jsonl give session, turns, exit code and no cost', () => {
  const summary = parseStream(lines('success.jsonl'));
  assert.equal(summary.sessionId, EXPECTED.sessionId);
  assert.equal(summary.turns, EXPECTED.turns);
  assert.equal(summary.resultExitCode, EXPECTED.exitCode);
  assert.equal(summary.premiumRequests, EXPECTED.premiumRequests);
  assert.equal(summary.hasResult, true);
  assert.equal(summary.waiting, undefined);
  assert.equal(summary.error, undefined);
  assert.equal(summary.badLines, 0);
  assert.ok(!('costUsd' in summary));
});

test('TC-1308 lines that are not JSON objects are counted and skipped, unknown events are ignored', () => {
  const summary = parseStream(['not json', '[1]', '', '{"type":"mystery","data":{}}', '{"type":"result","exitCode":0}']);
  assert.equal(summary.badLines, 3);
  assert.equal(summary.hasResult, true);
  assert.equal(summary.sessionId, undefined);
});

test('TC-1308 a user_input request is a question, an open permission request is pending', () => {
  const question = parseStream(lines('question.jsonl'));
  assert.equal(question.waiting?.kind, 'question');
  assert.match(question.waiting.detail, /deploy/);
  const open = parseStream(lines('permission-request.jsonl'));
  assert.equal(open.waiting, undefined);
  assert.equal(open.pendingPermission, 'shell: rm -rf build/');
});

test('TC-1308 a denied permission is listed and no longer pending, an approved one is not listed', () => {
  const denied = parseStream(lines('permission-denied.jsonl'));
  assert.equal(denied.pendingPermission, undefined);
  assert.deepEqual(denied.deniedTools, ['shell']);
  const approved = new StreamParser();
  approved.push('{"type":"permission.requested","data":{"requestId":"p","permissionRequest":{"kind":"write"}}}');
  approved.push('{"type":"permission.completed","data":{"requestId":"p","result":{"kind":"approved"}}}');
  assert.deepEqual(approved.summary().deniedTools, []);
  assert.equal(approved.summary().pendingPermission, undefined);
});

test('TC-1308 a session error keeps its type, message and status', () => {
  const summary = parseStream(lines('api-error-429.jsonl'));
  assert.deepEqual(summary.error, { type: 'rate_limit', message: 'Too many requests', status: 429 });
  assert.equal(summary.resultExitCode, 1);
  const other = parseStream(lines('other-error.jsonl'));
  assert.equal(other.error?.status, undefined);
});

test('TC-1308 turns fall back to the number of assistant messages when there are no turn events', () => {
  const summary = parseStream(['{"type":"assistant.message","data":{"content":"a"}}', '{"type":"assistant.message","data":{"content":"b"}}']);
  assert.equal(summary.turns, 2);
  assert.equal(parseStream([]).turns, undefined);
});

test('TC-1308 the recorded streams of CLI 1.0.115 give session, turns, premium requests and the exit code', () => {
  const root = join(FIXTURES, '..', '1.0.115');
  const read = (name: string): string[] => readFileSync(join(root, name), 'utf8').split('\n').filter((line) => line !== '');
  const success = parseStream(read('success.jsonl'));
  assert.equal(success.hasResult, true);
  assert.equal(success.resultExitCode, 0);
  assert.equal(success.premiumRequests, 1);
  assert.equal(success.turns, 5);
  assert.equal(success.badLines, 0);
  const edit = parseStream(read('edit-run.jsonl'));
  assert.equal(edit.resultExitCode, 0);
  assert.equal(edit.turns, 3);
  // The model gave an empty final answer: the CLI exits with 1 and writes no `session.error` event.
  const empty = parseStream(read('empty-response.jsonl'));
  assert.equal(empty.resultExitCode, 1);
  assert.equal(empty.error, undefined);
});

/** The values of `toolRunning()` while the lines arrive, without repeats. */
function toolStates(input: readonly string[]): boolean[] {
  const parser = new StreamParser();
  const states = [parser.toolRunning()];
  for (const line of input) {
    parser.push(line);
    if (states.at(-1) !== parser.toolRunning()) states.push(parser.toolRunning());
  }
  return states;
}

const event = (type: string, data: Record<string, unknown>): string => JSON.stringify({ type, data });
const began = (id: string): string => event('tool.execution_start', { toolCallId: id, toolName: 'bash' });
const ended = (id: string): string => event('tool.execution_complete', { toolCallId: id, success: true });

test('TC-1375 a tool of a recorded run counts as running from tool.execution_start to tool.execution_complete', () => {
  assert.deepEqual(toolStates(lines('edit-run.jsonl')), [false, true, false]);
  assert.deepEqual(toolStates(lines('success.jsonl')), [false, true, false, true, false]);
  // Two parallel calls of a recorded run: both start before the first one ends.
  assert.deepEqual(toolStates(lines('../1.0.115/edit-run.jsonl')), [false, true, false, true, false]);
});

test('TC-1376 parallel calls and calls of a subagent count until the last one ended', () => {
  assert.deepEqual(toolStates([began('task'), began('inner'), ended('inner'), ended('unknown'), ended('task')]), [false, true, false]);
});

test('TC-1377 a call without an end event ends with the result event', () => {
  assert.deepEqual(toolStates([began('a'), JSON.stringify({ type: 'result', exitCode: 0 })]), [false, true, false]);
});

test('TC-1378 no tool counts as running while a permission request has no answer', () => {
  const ask = event('permission.requested', { requestId: 'p1', permissionRequest: { kind: 'shell' } });
  const answer = event('permission.completed', { requestId: 'p1', result: { kind: 'approved' } });
  assert.deepEqual(toolStates([began('a'), ask, answer, ended('a')]), [false, true, false, true, false]);
});
