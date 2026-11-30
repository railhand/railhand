import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { OrchError } from '@railhand/core-api';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';

const CLOCK = fixedClock('2026-10-28T10:00:00Z');

test('TC-813 logger writes JSON lines with time, level, msg and fields to stdout and to the file', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'logs', 'process.jsonl');
  const out: string[] = [];
  const logger = createLogger({ clock: CLOCK, masker: new Masker(), file, stdout: (line) => out.push(line) });
  logger.info('hello', { storyKey: 'TASK-0001', count: 2 });
  logger.warn('careful');
  const lines = (await readFile(file, 'utf8')).trim().split('\n');
  assert.deepEqual(lines.map((line) => line + '\n'), out);
  assert.deepEqual(JSON.parse(lines[0] ?? ''), {
    time: '2026-10-28T10:00:00.000Z',
    level: 'info',
    msg: 'hello',
    storyKey: 'TASK-0001',
    count: 2,
  });
  assert.equal((JSON.parse(lines[1] ?? '') as { level: string }).level, 'warn');
});

test('TC-814 every log line is masked, also fields, nested values and errors', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'p.jsonl');
  const masker = new Masker();
  masker.register('my-api-secret');
  const logger = createLogger({ clock: CLOCK, masker, file, stdout: false });
  const error = new OrchError('transient', 'failed with Bearer abc123', { system: 'github' });
  logger.error('token my-api-secret and jdoe@example.com', { nested: { url: 'x?t=ghp_aaa111' }, error });
  const record = JSON.parse((await readFile(file, 'utf8')).trim()) as Record<string, unknown>;
  assert.equal(record.msg, 'token *** and j***@example.com');
  assert.deepEqual(record.nested, { url: 'x?t=***' });
  assert.deepEqual(record.error, { name: 'OrchError', message: 'failed with Bearer ***', kind: 'transient', system: 'github' });
});

test('TC-813 logger respects the level, adds child fields and a field cannot replace time or level', () => {
  const out: string[] = [];
  const base = createLogger({ clock: CLOCK, masker: new Masker(), stdout: (line) => out.push(line), level: 'warn' });
  const child = base.child({ module: 'github' });
  child.info('hidden');
  child.debug('hidden');
  child.error('shown', { level: 'fake', time: 'fake' });
  assert.equal(out.length, 1);
  const record = JSON.parse(out[0] ?? '') as Record<string, unknown>;
  assert.equal(record.module, 'github');
  assert.equal(record.level, 'error');
  assert.equal(record.time, '2026-10-28T10:00:00.000Z');
});
