import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { FailureRecord } from '@railhand/core-api';
import { openCounts, readAllFailures, readStoryFacts, selectFailures } from '../../src/engine/control-failures.ts';
import { Masker } from '../../src/log/mask.ts';
import { decide } from '../../src/workflow/decide.ts';
import type { Action } from '../../src/workflow/actions.ts';
import { buildCfg } from '../builders.ts';
import { obsWith, partRebase } from '../workflow/parts-helpers.ts';
import type { Harness } from './harness.ts';
import { KEY, partOf, setupStory } from './part-setup.ts';

const cfg = buildCfg();
const atLimit = { gateRounds: 0, ciRounds: 0, botRounds: 0, rebaseRounds: cfg.limits.maxFixRounds, replans: 0 };

/** A story with one part that is at the limit of its rebase loop, and the actions of the block. */
async function blockedAtLimit(t: TestContext): Promise<{ h: Harness; actions: Action[] }> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'REBASING', stateBefore: 'HUMAN_REVIEW', counters: atLimit })]);
  const actions = decide(await h.record(KEY), obsWith({}, { outcomes: [partRebase(1, ['src/a.kt'])] }), cfg, h.clock.now());
  await h.executor.execute(actions);
  return { h, actions };
}

/** The bodies of the messages that the tracker of the story has. */
async function messagesOf(h: Harness): Promise<string[]> {
  return (await h.tracker.readIssue(KEY)).comments.map((comment) => comment.body);
}

/** The failure records as the control API gives them, and the number of the open ones. */
async function failuresOf(h: Harness): Promise<{ all: FailureRecord[]; open: number }> {
  const found = await readAllFailures(h.paths);
  const facts = await readStoryFacts(h.state, found);
  return { all: selectFailures(found, {}, h.clock.now(), new Masker(), facts), open: openCounts(found, facts).get(KEY) ?? 0 };
}

test('TC-755 a block at a round limit leaves one tracker message and one open limit record, also when the actions run again (AC-702.13)', async (t) => {
  const { h, actions } = await blockedAtLimit(t);
  // The process stopped before the state change was saved, so the same actions run again.
  await h.executor.execute(actions);

  const messages = await messagesOf(h);
  assert.equal(messages.filter((body) => body.includes('The rebase has conflicts after 3 rounds')).length, 1);
  const { all, open } = await failuresOf(h);
  assert.equal(all.length, 1);
  const [record] = all;
  assert.deepEqual([record?.what, record?.status, record?.decision, record?.part, record?.step, record?.attempt, record?.limit], ['limit', 'blocked', 'block', 1, 'REBASING', 3, 3]);
  assert.match(record?.message ?? '', /src\/a\.kt/);
  assert.equal(open, 1, 'the record counts as a problem while the part is blocked');
});

test('TC-755 a second block at the limit after a resume gives a second message and record, and only that one is open (AC-702.13)', async (t) => {
  const { h } = await blockedAtLimit(t);
  h.clock.advance(1000);
  await h.executor.execute(decide(await h.record(KEY), obsWith({}, { signals: [{ kind: 'resume' }] }), cfg, h.clock.now()));
  assert.equal((await failuresOf(h)).open, 0);

  const record = await h.record(KEY);
  const [part] = record.parts;
  assert.ok(part !== undefined);
  part.counters.rebaseRounds = cfg.limits.maxFixRounds;
  await h.state.save(record);
  h.clock.advance(1000);
  await h.executor.execute(decide(await h.record(KEY), obsWith({}, { outcomes: [partRebase(1, ['src/a.kt'], 4)] }), cfg, h.clock.now()));

  assert.equal((await messagesOf(h)).filter((body) => body.includes('The rebase has conflicts')).length, 2);
  const { all, open } = await failuresOf(h);
  assert.equal(all.length, 2);
  assert.equal(open, 1);
});
