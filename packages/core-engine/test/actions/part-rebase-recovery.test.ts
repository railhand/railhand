import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { GateReport } from '../../src/engine/services.ts';
import { buildSpec } from '../builders.ts';
import type { Harness } from './harness.ts';
import { BRANCH, KEY, partOf, pushToDefault, REPO, setupStory, writeInCheckout } from './part-setup.ts';

/** Ends the run right after the next `remove-checkout`, as a kill does: the actions after it never run. Returns true once it did. */
function killAfterRemoveCheckout(h: Harness): () => boolean {
  const execute = h.executor.execute.bind(h.executor);
  let killed = false;
  h.executor.execute = (actions) => {
    const index = actions.findIndex((action) => action.kind === 'remove-checkout');
    if (killed || index < 0) return execute(actions);
    killed = true;
    return execute(actions.slice(0, index + 1));
  };
  return () => killed;
}

/** Runs ticks until the goal is true. A failed action of any tick fails the test. */
async function tickUntil(h: Harness, goal: () => boolean | Promise<boolean>): Promise<void> {
  for (let index = 0; index < 10 && !(await goal()); index += 1) {
    const { report } = await h.tick(KEY);
    assert.deepEqual(report.failedStories, [], 'no action failed');
  }
  assert.ok(await goal(), 'the goal was not reached');
}

/** A part with a checkout, a commit on its pushed branch and an open pull request that cannot be merged any more. */
async function conflictingPart(t: TestContext): Promise<Harness> {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, `${KEY}-01`, 'src/Endpoint.kt', 'class Endpoint\n');
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: `${KEY}-01:implement-part:1` };
  await h.executor.execute([
    { kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'push-1' },
    { kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: { title: 'Add the endpoint', body: 'Body.' }, openComments: [], warnings: [], idempotencyKey: 'pr-1' },
    { kind: 'remove-checkout', storyKey: KEY, part: 1 },
  ]);
  const record = await h.record(KEY);
  const [part] = record.parts;
  assert.ok(part !== undefined);
  part.state = 'HUMAN_REVIEW';
  await h.state.save(record);
  await pushToDefault(h, 'other.txt', 'other\n');
  h.codeHost?.setPullRequest(REPO, 1, { mergeable: false });
  return h;
}

test('TC-885 a kill after remove-checkout at the end of a rebase makes the checkout again and ends the rebase, and the part is not blocked', async (t) => {
  const h = await conflictingPart(t);
  const killed = killAfterRemoveCheckout(h);
  await tickUntil(h, killed);
  assert.equal((await h.record(KEY)).parts[0]?.state, 'REBASING', 'the kill came before the new state was saved');
  await assert.rejects(stat(h.paths.checkoutDir(`${KEY}-01`)), 'the checkout is gone');
  const pushed = await h.codeHost?.branchTip(REPO, BRANCH);
  h.codeHost?.setPullRequest(REPO, 1, { mergeable: true });
  await tickUntil(h, async () => (await h.record(KEY)).parts[0]?.state === 'HUMAN_REVIEW');
  assert.equal(await h.codeHost?.branchTip(REPO, BRANCH), pushed, 'the rebased branch is unchanged');
  assert.equal(h.codeHost?.createdReviews(REPO, 1).length, 1, 'one comment about the rebase');
  await assert.rejects(stat(h.paths.checkoutDir(`${KEY}-01`)), 'the checkout is removed again');
  assert.deepEqual(h.failures.failures, []);
});

test('TC-886 a kill after remove-checkout of a rebased part that gives way to an earlier part still moves it back to PLANNED', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'PR_REVIEW', branch: 'ai/task-0001-01-first' }), partOf(2, { state: 'REBASING', stateBefore: 'AI_REVIEW', branch: BRANCH })]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }]);
  const conflict: GateReport = { gate: 5, status: 'FAILED', command: 'touches', durationMs: 1, excerpt: '', reason: 'part 1 changes the same files', findings: [], conflicts: [{ part: 1, path: 'src/Endpoint.kt' }] };
  h.gates.queue([conflict]);
  await h.executor.execute([
    { kind: 'create-checkout', storyKey: KEY, part: 2, from: 'default' },
    { kind: 'run-code-gates', storyKey: KEY, part: 2, stage: 'fix', round: 1 },
  ]);
  const killed = killAfterRemoveCheckout(h);
  await tickUntil(h, killed);
  await tickUntil(h, async () => (await h.record(KEY)).parts[1]?.state === 'PLANNED');
  assert.deepEqual(h.failures.failures, []);
});
