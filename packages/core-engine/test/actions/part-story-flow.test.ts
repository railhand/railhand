import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import type { GateReport } from '../../src/engine/services.ts';
import type { UnitInput } from '../../src/runs/types.ts';
import { buildSpec } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { KEY, REPO } from './part-setup.ts';

const RESULT = { summary: 'done', changedFiles: [], notes: [] };
const NO_FINDINGS = { findings: [], summary: 'ok' };

function planFor(n: number): unknown {
  return { plan: `# Plan ${String(n)}`, tasks: [{ id: 'T1', title: 'Task', requirementIds: [`REQ-00${String(n)}`], testCaseIds: [`TC-00${String(n)}`], touches: [`src/part${String(n)}.kt`], dependsOn: [] }] };
}

/** An implementation that writes one file into the checkout, as the agent does. */
function implement(input: UnitInput): unknown {
  const file = join(input.checkout ?? '', 'src', `part${String(input.partNumber)}.kt`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `class Part${String(input.partNumber)}\n`);
  return RESULT;
}

/** Ticks until the goal. A person merges the pull request of each part in `HUMAN_REVIEW`, except the parts in `hold`. */
async function run(h: Harness, until: (record: StoryRecord) => boolean, hold: readonly number[] = [], max = 60): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (until(record)) return record;
    if (h.codeHost !== undefined) {
      for (const part of record.parts) {
        if (part.state === 'HUMAN_REVIEW' && part.pr !== undefined && !hold.includes(part.number)) h.codeHost.setPullRequest(REPO, part.pr.number, { state: 'closed', merged: true });
      }
    }
    await h.tick(KEY);
  }
  throw new Error(`The story did not reach the goal. State: ${(await h.record(KEY)).state}`);
}

test('TC-332 two parts go from the approved spec through plan, code, gates and pull request to DONE', async (t) => {
  const h = await makeHarness(t, { codeHost: true });
  await h.start(featureStart());
  const record = await h.record(KEY);
  record.state = 'SPEC_REVIEW';
  await h.state.save(record);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  h.docs.setReview(KEY, 'approved');
  for (const n of [1, 2]) {
    h.units.queue('write-plan', planFor(n));
    h.units.queue('review-plan', NO_FINDINGS);
    h.units.queue('implement-part', implement);
    h.units.queue('write-pr-description', { title: `Part ${String(n)}`, body: `Body of part ${String(n)}.` });
  }
  const planned = await run(h, (state) => state.parts.length === 2 && state.parts.every((part) => part.state !== 'PLANNING' && part.state !== 'PLAN_REVIEW'));
  assert.deepEqual(planned.parts.map((part) => part.planVersion), [1, 1]);
  assert.deepEqual(h.tracker.subTaskKeys(KEY), [`${KEY}-01`, `${KEY}-02`]);
  assert.deepEqual(h.tracker.blockedBy(`${KEY}-02`), [`${KEY}-01`]);
  const attached = h.tracker.storedFiles(`${KEY}-01`).map((file) => file.name).sort();
  assert.deepEqual(attached, ['plan-01-add-endpoint-v1.md', 'spec-01-add-endpoint.md', 'tasks-01-add-endpoint-v1.json']);
  const review = await run(h, (state) => state.state === 'HUMAN_REVIEW', [2]);
  assert.deepEqual(review.parts.map((part) => part.state), ['DONE', 'HUMAN_REVIEW']);
  assert.equal(h.codeHost?.pullRequests(REPO).length, 2);
  assert.equal(h.notifier.ofKind('pr-ready').length, 2);
  assert.equal(h.notifier.ofKind('story-ready').length, 1);
  const done = await run(h, (state) => state.state === 'DONE');
  assert.deepEqual(done.parts.map((part) => part.state), ['DONE', 'DONE']);
  assert.equal(h.codeHost.pullRequests(REPO).every((pr) => pr.draft), true);
  assert.deepEqual((await h.codeHost.branches(REPO)).length, 3);
  assert.deepEqual(h.failures.failures, []);
  assert.equal((await h.tick(KEY)).actions.length, 0);
});

function failedGate3(): GateReport {
  return { gate: 3, status: 'FAILED', command: 'mvn test', durationMs: 3, excerpt: 'ERROR tests failed', reason: 'tests failed', findings: [] };
}

function edit(input: UnitInput): unknown {
  writeFileSync(join(input.checkout ?? '', 'src', 'part1.kt'), `class Part1 // ${input.promptId}\n`);
  return RESULT;
}

test('TC-323 TC-328 a failed gate is fixed, then a bot comment is fixed, answered and resolved before human review', async (t) => {
  const h = await makeHarness(t, { codeHost: true, hostFacts: { botReviewer: 'copilot', reviewers: ['alice'], reviewerTeams: [] } });
  await h.start(featureStart());
  const record = await h.record(KEY);
  record.state = 'SPEC_REVIEW';
  await h.state.save(record);
  const one = buildSpec();
  one.parts = one.parts.slice(0, 1);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: one }]);
  h.docs.setReview(KEY, 'approved');
  h.units.queue('write-plan', planFor(1)).queue('review-plan', NO_FINDINGS).queue('implement-part', implement).queue('fix-gate', edit).queue('write-pr-description', { title: 'Part 1', body: 'Body.' });
  h.units.queue('handle-pr-comment', (input: UnitInput) => {
    edit(input);
    return { action: 'fix', reply: 'Fixed.' };
  });
  h.gates.queue([failedGate3()]);
  await run(h, (state) => state.parts.at(0)?.state === 'PR_REVIEW' && h.codeHost?.botReviewRequests(REPO, 1) === 1);
  const host = h.codeHost;
  assert.ok(host !== undefined);
  const base = h.clock.now().getTime();
  host.addBotReview(REPO, 1, { id: 'r1', author: 'copilot', submittedAt: new Date(base + 10_000).toISOString(), state: 'COMMENTED', body: '' });
  host.addThread(REPO, 1, { id: 'bot-1', isResolved: false, isOutdated: false, authorType: 'Bot', comments: [{ id: 'bc', author: 'copilot', authorType: 'Bot', body: 'Rename this', createdAt: new Date(base + 10_000).toISOString() }] });
  h.clock.advance(60_000);
  await run(h, (state) => state.parts.at(0)?.state === 'PR_REVIEW' && host.botReviewRequests(REPO, 1) === 2);
  host.addBotReview(REPO, 1, { id: 'r2', author: 'copilot', submittedAt: new Date(base + 70_000).toISOString(), state: 'COMMENTED', body: '' });
  const review = await run(h, (state) => state.parts.at(0)?.state === 'HUMAN_REVIEW');
  const part = review.parts[0];
  assert.deepEqual(part?.counters, { gateRounds: 1, ciRounds: 0, botRounds: 1, rebaseRounds: 0, replans: 0 });
  assert.deepEqual(part.handledThreadIds, ['bot-1']);
  const threads = await host.listReviewThreads(REPO, 1);
  assert.equal(threads.at(0)?.isResolved, true);
  assert.match(threads.at(0)?.comments.at(-1)?.body ?? '', /Fixed\.\n\nFixed in .*\/commits\//);
  assert.equal(host.pullRequests(REPO).at(0)?.draft, true);
  assert.deepEqual(host.reviewerRequests(REPO, 1), [{ users: ['alice'], teams: [] }]);
  assert.deepEqual(h.units.calls.of('run').map((call) => call.args[0]), ['write-plan', 'review-plan', 'implement-part', 'fix-gate', 'write-pr-description', 'handle-pr-comment']);
  assert.deepEqual(h.gates.codeRequests.map((request) => request.stage), ['fix', 'fix', 'pre-pr', 'review', 'fix', 'pre-pr', 'review']);
  assert.deepEqual(h.failures.failures, []);
});
