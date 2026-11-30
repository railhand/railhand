import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError, parseStoryRecord, PartRecordSchema, StoryRecordSchema, type StoryRecord } from '../src/index.ts';
import { part, story } from './builders.ts';

test('TC-108 a record with schemaVersion 1 passes', () => {
  const record = story();
  const result = parseStoryRecord(JSON.parse(JSON.stringify(record)));
  assert.ok(!(result instanceof Error));
  assert.deepEqual(result, record);
});

test('TC-108 a record with schemaVersion 2 returns a permanent OrchError', () => {
  const result = parseStoryRecord({ ...story(), schemaVersion: 2 });
  assert.ok(result instanceof OrchError);
  assert.equal(result.kind, 'permanent');
  assert.match(result.message, /schemaVersion 2/);
});

test('TC-108 any other schema error returns a permanent OrchError that names the path', () => {
  const broken = { ...story(), priority: 9 };
  const result = parseStoryRecord(broken);
  assert.ok(result instanceof OrchError);
  assert.equal(result.kind, 'permanent');
  assert.match(result.message, /priority/);
  for (const value of [null, 'text', 42, {}, { schemaVersion: 'one' }]) {
    const other = parseStoryRecord(value);
    assert.ok(other instanceof OrchError, JSON.stringify(value));
    assert.equal(other.kind, 'permanent');
  }
});

test('TC-108 the record schemas have schemaVersion 1 and reject unknown keys', () => {
  assert.equal(StoryRecordSchema.safeParse({ ...story(), extra: 1 }).success, false);
  assert.equal(PartRecordSchema.safeParse({ ...part(), extra: 1 }).success, false);
  assert.equal(PartRecordSchema.safeParse(part()).success, true);
  const full: StoryRecord = story({
    stateBefore: 'ANALYZING',
    repository: 'public:yourcompany/demo-service',
    pullRequestUrl: 'https://github.yourcompany.example/yourcompany/demo-service/pull/1',
    costUsd: 1.5,
    parts: [part({ pr: { number: 1, url: 'https://github.yourcompany.example/yourcompany/demo-service/pull/1' }, branch: 'b' })],
  });
  assert.equal(StoryRecordSchema.safeParse(full).success, true);
});

test('an old record without counters.transientRetries loads with an empty map', () => {
  const old = JSON.parse(JSON.stringify(story())) as { counters: Record<string, unknown> };
  delete old.counters.transientRetries;
  const result = parseStoryRecord(old);
  assert.ok(!(result instanceof Error));
  assert.deepEqual(result.counters.transientRetries, {});
});

test('counters.transientRetries keeps the count of each unit family and rejects a negative count', () => {
  const record = story({ counters: { refinementRounds: 1, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: { 'TASK-0001:analyze-requirements': 3 } } });
  const result = parseStoryRecord(JSON.parse(JSON.stringify(record)));
  assert.ok(!(result instanceof Error));
  assert.deepEqual(result.counters.transientRetries, { 'TASK-0001:analyze-requirements': 3 });
  assert.equal(StoryRecordSchema.safeParse({ ...record, counters: { ...record.counters, transientRetries: { u: -1 } } }).success, false);
});
