import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseStream } from '../src/index.ts';
import { FIXTURES } from './helpers/fake-claude.ts';

async function lines(name: string): Promise<string[]> {
  return (await readFile(join(FIXTURES, name), 'utf8')).split('\n').filter((line) => line !== '');
}

interface Expected {
  sessionId: string;
  costUsd: number;
  turns: number;
  isError: boolean;
  skills: string[];
}

test('TC-1302 parseStream reads session, cost, turns and skills of success.jsonl', async () => {
  const expected = JSON.parse(await readFile(join(FIXTURES, 'expected.json'), 'utf8')) as Expected;
  const summary = parseStream(await lines('success.jsonl'));
  assert.equal(summary.sessionId, expected.sessionId);
  assert.equal(summary.costUsd, expected.costUsd);
  assert.equal(summary.turns, expected.turns);
  assert.equal(summary.isError, expected.isError);
  assert.deepEqual(summary.skills, expected.skills);
  assert.equal(summary.hasResult, true);
  assert.equal(summary.waiting, undefined);
});

test('TC-1302 the values come from the last result event and bad lines are counted', () => {
  const summary = parseStream([
    'not json',
    '{"type":"system","subtype":"init","session_id":"a","skills":[]}',
    '{"type":"result","is_error":false,"num_turns":1,"total_cost_usd":0.1,"session_id":"a"}',
    '{"type":"result","is_error":false,"num_turns":3,"total_cost_usd":0.3,"session_id":"b"}',
    '[1,2]',
  ]);
  assert.equal(summary.turns, 3);
  assert.equal(summary.costUsd, 0.3);
  assert.equal(summary.sessionId, 'a');
  assert.equal(summary.badLines, 2);
});

test('TC-1302 a result without an init event gives the session of the result, skills fall back to slash commands', () => {
  const summary = parseStream(['{"type":"result","is_error":false,"session_id":"z"}']);
  assert.equal(summary.sessionId, 'z');
  assert.equal(summary.skills, undefined);
  const fallback = parseStream(['{"type":"system","subtype":"init","session_id":"q","slash_commands":["tdd"]}']);
  assert.deepEqual(fallback.skills, ['tdd']);
});

test('TC-1304 a permission request and a question to the user are found', async () => {
  const permission = parseStream(await lines('permission-request.jsonl'));
  assert.equal(permission.waiting?.kind, 'permission');
  assert.match(permission.waiting.detail, /Bash/);
  const question = parseStream(await lines('question.jsonl'));
  assert.equal(question.waiting?.kind, 'question');
});

test('TC-1305 API errors are read from the result event', async () => {
  const overloaded = parseStream(await lines('api-error-529.jsonl'));
  assert.equal(overloaded.isError, true);
  assert.equal(overloaded.apiStatus, 529);
  const auth = parseStream(await lines('auth-error.jsonl'));
  assert.equal(auth.isError, true);
  assert.equal(auth.apiStatus, undefined);
  assert.match(auth.resultText ?? '', /Invalid API key/);
  const turns = parseStream(await lines('max-turns.jsonl'));
  assert.equal(turns.resultSubtype, 'error_max_turns');
});

test('TC-1302 denied tools of the result are listed', async () => {
  const summary = parseStream(await lines('permission-denied.jsonl'));
  assert.deepEqual(summary.permissionDenials, ['Bash']);
});
