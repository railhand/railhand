import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { buildSpec, gate1, review } from '../builders.ts';
import { classifyFailure } from '../../src/lead/failures.ts';
import { leadStoryOf } from '../../src/lead/snapshot.ts';
import { cfgOf } from '../lead/helpers.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { StepFailure } from '../../src/engine/services.ts';
import type { Harness } from './harness.ts';
import { partOf, setupStory } from './part-setup.ts';

const KEY = 'TASK-0001';
const FINDING = { id: 'F-1', severity: 'HIGH' as const, ruleId: 'SPEC-1', quote: 'fast', text: 'Vague word', fix: 'Use a number' };

async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 12): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    const { actions } = await h.tick(KEY);
    if (actions.length === 0) break;
  }
  return h.record(KEY);
}

test('TC-335 resume of a story that the fix limit blocked resets the counter in the saved record (AC-318.2)', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  h.units.queue('write-spec', buildSpec());
  h.units.queue('fix-spec', buildSpec(), buildSpec(), buildSpec(), buildSpec());
  h.gates.queue(...Array.from({ length: 6 }, () => [gate1('FAILED', [FINDING])]));
  await h.start(featureStart());
  const blocked = await until(h, (record) => record.state === 'BLOCKED', 30);
  assert.equal(blocked.state, 'BLOCKED');
  assert.equal(blocked.counters.specFixRounds, h.cfg.limits.maxFixRounds);
  h.tracker.pushSignal(KEY, { kind: 'resume' });
  await h.tick(KEY);
  const resumed = await h.record(KEY);
  assert.equal(resumed.state, 'SPEC_DRAFTING');
  assert.equal(resumed.counters.specFixRounds, 0, 'the saved record has the reset counter');
  h.tracker.clearSignals(KEY);
  await until(h, (record) => record.counters.specFixRounds > 0, 4);
  assert.notEqual((await h.record(KEY)).state, 'BLOCKED', 'the story is not blocked again at its first new round');
});

test('a failed fix unit with a transient error does not use up a fix round (AC-702.1)', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  h.units.queue('write-spec', buildSpec());
  h.gates.queue([gate1('FAILED', [FINDING])]);
  await h.start(featureStart());
  h.units.failNext('fix-spec', 1, 'transient');
  await until(h, () => h.failures.failures.some((failure) => failure.step === 'fix-spec'), 20);
  assert.equal(h.failures.failures.filter((failure) => failure.step === 'fix-spec').length, 1);
  assert.equal((await h.record(KEY)).counters.specFixRounds, 0);
});

test('a failed agent unit carries the masked tail of its log, at most maxLogLines lines (AC-704.2, AC-706.1)', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  h.units.queue('write-spec', buildSpec());
  h.gates.queue([gate1('FAILED', [FINDING])]);
  await h.start(featureStart());
  const runDir = join(h.paths.storyDir(KEY), 'run');
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'agent.log'), `${Array.from({ length: 500 }, (_, index) => `line ${String(index + 1)}`).join('\n')}\n`);
  h.units.failNext('fix-spec');
  await until(h, () => h.failures.failures.some((failure) => failure.step === 'fix-spec'), 20);
  const failure = h.failures.failures.find((entry) => entry.step === 'fix-spec');
  const lines = failure?.logExcerpt?.split('\n') ?? [];
  assert.equal(lines.length, 200);
  assert.equal(lines.at(-1), 'line 500');
  assert.equal(lines[0], 'line 301');
  assert.equal(failure?.runDir, runDir);
});

/** Ticks until the next unit of the step fails, then marks the failure as used, like the Team Lead does for a retry. */
async function failedOnce(h: Harness, step: string, round: number): Promise<StepFailure> {
  await until(h, () => h.failures.failures.some((failure) => failure.unitId.endsWith(`:${step}:${String(round)}`)), 20);
  const failure = h.failures.failures.at(-1);
  assert.ok(failure !== undefined);
  assert.equal(failure.unitId.endsWith(`:${step}:${String(round)}`), true);
  await h.executor.execute([{ kind: 'update-record', storyKey: KEY, handle: [failure.unitId] }]);
  return failure;
}

test('TC-708 a failed agent unit counts as a round of its loop, also a unit that has no counter of its own (AC-702.4)', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  await h.start(featureStart());
  h.units.failNext('write-spec', 2);
  await failedOnce(h, 'write-spec', 1);
  assert.equal((await h.record(KEY)).counters.specFixRounds, 1);
  await failedOnce(h, 'write-spec', 2);
  assert.equal((await h.record(KEY)).counters.specFixRounds, 2);
});

test('TC-707 three failed agent units end in LEAD-LIMIT, although teamLead.onError says retry for agent errors', async (t) => {
  const h = await makeHarness(t);
  h.units.queue('analyze-requirements', review());
  await h.start(featureStart());
  h.units.failNext('write-spec', 3);
  const cfg = cfgOf({ teamLead: { onError: { agent: 'retry' } } });
  const rules: string[] = [];
  for (const round of [1, 2, 3]) {
    const failure = await failedOnce(h, 'write-spec', round);
    const verdict = classifyFailure(leadStoryOf(await h.record(KEY), { outcomes: [], pending: [], extraFailures: [failure] }), failure, cfg, h.clock.now());
    rules.push(verdict.type === 'choice' ? verdict.choice.rule : verdict.rule);
  }
  assert.deepEqual(rules, ['LEAD-ASK', 'LEAD-ASK', 'LEAD-LIMIT']);
});

test('a failed agent unit of a part counts as a round of the loop of the part', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1)]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  h.units.failNext('implement-part', 1);
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'implement-part', round: 1, partNumber: 1 }]);
  assert.equal((await h.record(KEY)).parts.at(0)?.counters.gateRounds, 1);
  h.units.failNext('fix-gate', 1, 'transient');
  await h.executor.execute([{ kind: 'run-unit', storyKey: KEY, promptId: 'fix-gate', round: 1, partNumber: 1, partCounter: 'gateRounds' }]);
  assert.equal((await h.record(KEY)).parts.at(0)?.counters.gateRounds, 1, 'a transient failure counts no round');
});
