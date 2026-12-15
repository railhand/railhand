import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FailureRecord } from '@railhand/core-api';
import { fixedClock } from '@railhand/core-testkit';
import { leadStatusCommand } from '../../src/commands/lead-status.ts';
import type { LeadStatusData } from '../../src/commands/lead-status.ts';
import { NOW, cfgOf, unitOf } from '../lead/helpers.ts';
import { output } from './helpers.ts';

const failure = (time: string): FailureRecord => ({ id: 'F-1', time, storyKey: 'TASK-0001', step: 'fix-spec', what: 'error', kind: 'agent', message: 'stalled', attempt: 1, status: 'blocked', decision: 'block' });

function data(): LeadStatusData {
  return {
    running: [{ id: 'TASK-0009:write-spec:1', storyKey: 'TASK-0009', agent: true, needs: [], startedAt: NOW.toISOString() }],
    queue: [
      unitOf({ id: 'TASK-0001:write-spec:1', tier: 5 }),
      unitOf({ id: 'TASK-0002-01:fix-gate:2', tier: 1, reason: 'CI failed on PR #42', partNumber: 1 }),
      unitOf({ id: 'TASK-0003:analyze-requirements:1', tier: 6 }),
    ],
    breakers: [{ system: 'tracker', failures: 5, status: 'open', since: NOW.toISOString() }, { system: 'github', failures: 0, status: 'closed' }],
    blocked: [{ storyKey: 'TASK-0004', partNumber: 2, reason: 'restart-limit' }],
    failures: [failure('2026-10-28T08:00:00.000Z'), failure('2026-10-20T08:00:00.000Z')],
  };
}

test('TC-728 lead status shows each queue line with its tier reason, the open breaker, the blocked unit and recent failures', async () => {
  const io = output();
  const code = await leadStatusCommand(['status'], { clock: fixedClock(NOW.toISOString()), cfg: cfgOf(), load: () => Promise.resolve(data()) }, io);
  assert.equal(code, 0);
  const text = io.lines.join('\n');
  assert.match(text, /1\. TASK-0002-01:fix-gate:2 .*tier 1: CI failed on PR #42/);
  assert.match(text, /2\. TASK-0001:write-spec:1 .*tier 5: story spec/);
  assert.match(text, /3\. TASK-0003:analyze-requirements:1 .*tier 6: analysis and knowledge/);
  assert.match(text, /tracker {2}open {2}since/);
  assert.doesNotMatch(text, /github {2}closed/);
  assert.match(text, /TASK-0004 part 02 {2}restart-limit/);
  assert.match(text, /TASK-0009:write-spec:1/);
  assert.equal(io.lines.filter((line) => line.includes('stalled')).length, 1);
});

test('lead status prints "none" for empty parts, and an unknown word exits with 2', async () => {
  const io = output();
  const empty: LeadStatusData = { running: [], queue: [], breakers: [], blocked: [], failures: [] };
  const deps = { clock: fixedClock(NOW.toISOString()), cfg: cfgOf(), load: () => Promise.resolve(empty) };
  assert.equal(await leadStatusCommand([], deps, io), 0);
  assert.equal(io.lines.filter((line) => line.trim() === 'none').length, 4);
  assert.equal(await leadStatusCommand(['oops'], deps, io), 2);
});

test('TC-734 lead status lists the tokens of each story that has a number, in plain text, and nothing when no story has one', async () => {
  const io = output();
  const withTokens: LeadStatusData = {
    ...data(),
    tokens: [
      { storyKey: 'TASK-0001', usage: { inputTokens: 12345, outputTokens: 678 } },
      { storyKey: 'TASK-0002', usage: { inputTokens: 4, outputTokens: 123, cacheReadTokens: 35229, cacheWriteTokens: 4266 } },
    ],
  };
  const deps = { clock: fixedClock(NOW.toISOString()), cfg: cfgOf(), load: () => Promise.resolve(withTokens) };
  assert.equal(await leadStatusCommand(['status'], deps, io), 0);
  const text = io.lines.join('\n');
  assert.match(text, /Agent tokens:\n {2}TASK-0001 {2}12,345 input, 678 output\n {2}TASK-0002 {2}4 input, 123 output, 35,229 cache read, 4,266 cache write/);
  assert.doesNotMatch(text, /[$€]|USD/);
  const plain = output();
  await leadStatusCommand(['status'], { ...deps, load: () => Promise.resolve(data()) }, plain);
  assert.doesNotMatch(plain.lines.join('\n'), /Agent tokens/);
});

test('TC-735 lead status lists the agent run counts of each story and omits the section when no story has runs', async () => {
  const io = output();
  const withRuns: LeadStatusData = {
    ...data(),
    runs: [
      { storyKey: 'TASK-0001', stats: { total: 12, repairs: 2, failed: 3 } },
      { storyKey: 'TASK-0002', stats: { total: 4, repairs: 0, failed: 0 } },
    ],
  };
  const deps = { clock: fixedClock(NOW.toISOString()), cfg: cfgOf(), load: () => Promise.resolve(withRuns) };
  assert.equal(await leadStatusCommand(['status'], deps, io), 0);
  const text = io.lines.join('\n');
  assert.match(text, /Agent runs:\n {2}TASK-0001 {2}12 runs, 2 repairs, 3 failed\n {2}TASK-0002 {2}4 runs/);
  const plain = output();
  await leadStatusCommand(['status'], { ...deps, load: () => Promise.resolve(data()) }, plain);
  assert.doesNotMatch(plain.lines.join('\n'), /Agent runs:/);
});
