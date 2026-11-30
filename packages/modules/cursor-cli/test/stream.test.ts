import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseStream, StreamParser } from '../src/index.ts';
import { FIXTURES } from './helpers/fake-cursor.ts';

async function lines(name: string): Promise<string[]> {
  return (await readFile(join(FIXTURES, name), 'utf8')).split('\n').filter((line) => line !== '');
}

test('TC-1311 the success fixture gives the values of expected.json', async () => {
  const expected = JSON.parse(await readFile(join(FIXTURES, 'expected.json'), 'utf8')) as Record<string, unknown>;
  const summary = parseStream(await lines('success.jsonl'));
  assert.equal(summary.sessionId, expected.sessionId);
  assert.equal(summary.model, expected.model);
  assert.equal(summary.isError, expected.isError);
  assert.equal(summary.toolCalls, expected.toolCalls);
  assert.equal(summary.hasResult, true);
  assert.equal(summary.resultSubtype, 'success');
  assert.equal(summary.badLines, 0);
});

test('TC-1311 an edit run counts its tool calls', async () => {
  assert.equal(parseStream(await lines('edit-run.jsonl')).toolCalls, 2);
});

test('TC-1307 the stream has no cost and no turns', async () => {
  const summary = parseStream(await lines('success.jsonl')) as unknown as Record<string, unknown>;
  assert.equal(summary.costUsd, undefined);
  assert.equal(summary.turns, undefined);
});

test('TC-1311 an error result keeps its text and a status found in it', async () => {
  const summary = parseStream(await lines('error-503.jsonl'));
  assert.equal(summary.isError, true);
  assert.equal(summary.apiStatus, 503);
  assert.match(summary.resultText ?? '', /unavailable/);
});

test('TC-1311 a stream without result event has hasResult false', async () => {
  const summary = parseStream(await lines('no-result.jsonl'));
  assert.equal(summary.hasResult, false);
  assert.equal(summary.sessionId, 'c-1');
});

test('TC-1311 bad lines are counted and skipped, a later result replaces an earlier one', () => {
  const parser = new StreamParser();
  parser.push('not json');
  parser.push('[1,2]');
  parser.push('{"type":"unknown"}');
  parser.push('{"type":"system","subtype":"other","session_id":"x"}');
  parser.push('{"type":"result","subtype":"error","is_error":true,"result":"first","session_id":"r-1"}');
  parser.push('{"type":"result","subtype":"success","is_error":false,"session_id":"r-2"}');
  const summary = parser.summary();
  assert.equal(summary.badLines, 2);
  assert.equal(summary.sessionId, 'r-2');
  assert.equal(summary.isError, false);
  assert.equal(summary.resultText, undefined);
});

test('TC-1311 the recorded fixtures of the real CLI 2026.11.22-e9042b2 give the values of their expected.json', async () => {
  const dir = join(FIXTURES, '..', '2026.11.22-e9042b2');
  const read = async (name: string): Promise<string[]> => (await readFile(join(dir, name), 'utf8')).split('\n').filter((line) => line !== '');
  const expected = JSON.parse(await readFile(join(dir, 'expected.json'), 'utf8')) as Record<string, unknown>;
  const success = parseStream(await read('success.jsonl'));
  assert.deepEqual([success.sessionId, success.model, success.isError, success.toolCalls], [expected.sessionId, expected.model, expected.isError, expected.toolCalls]);
  assert.deepEqual([success.hasResult, success.resultSubtype, success.badLines], [true, 'success', 0]);
  const edit = parseStream(await read('edit-run.jsonl'));
  assert.deepEqual([edit.toolCalls, edit.hasResult, edit.badLines], [1, true, 0]);
});
