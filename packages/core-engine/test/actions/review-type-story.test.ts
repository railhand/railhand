import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { review } from '../builders.ts';
import { featureStart, makeHarness } from './harness.ts';
import type { Harness } from './harness.ts';
import { PR_URL, REPO, addPullRequestGates, appFinding, openPullRequest } from './review-fixture.ts';

const KEY = 'TASK-0001';

async function until(h: Harness, done: (record: StoryRecord) => boolean, max = 15): Promise<StoryRecord> {
  for (let index = 0; index < max; index += 1) {
    const record = await h.record(KEY);
    if (done(record)) return record;
    const { actions } = await h.tick(KEY);
    if (actions.length === 0) break;
  }
  return h.record(KEY);
}

test('a `type: review` story with a model result of kind feature and questions is still reviewed, and the analysis reaches the review runs', async (t) => {
  const h = await makeHarness(t, { codeHost: true });
  const host = h.codeHost;
  assert.ok(host);
  await openPullRequest(t, host);
  const order: string[] = [];
  addPullRequestGates(h, order);
  const run = h.units.run.bind(h.units);
  h.units.run = (input) => {
    order.push(input.promptId);
    return run(input);
  };
  const question = { id: 'Q-1', title: 'Which one?', context: 'c', options: [], recommended: '' };
  h.units.queue('analyze-requirements', review({ kind: 'feature', questions: [question], requirements: [{ id: 'REQ-077', text: 'Review the app', acceptanceCriteria: ['AC-077.1'] }] }));
  h.units.queue('review-code-spec', { findings: [appFinding('1', 'HIGH', 2)], summary: 'ok' });
  h.units.queue('review-code-standards', { findings: [], summary: 'ok' });
  await h.start(featureStart({ kind: 'review', pullRequestUrl: PR_URL }));
  const record = await until(h, (entry) => entry.state === 'REVIEWED');
  assert.equal(record.state, 'REVIEWED');
  assert.equal(record.kind, 'review');
  assert.equal(record.history.some((entry) => entry.to === 'NEEDS_REFINEMENT' || entry.to === 'SPEC_DRAFTING'), false, 'no question round and no spec');
  // The analysis ran after the pull request was read and the knowledge was loaded (AC-320.3), and before the reviews.
  assert.deepEqual(order.filter((id) => id !== 'gate-5'), ['analyze-requirements', 'review-code-spec', 'review-code-standards']);
  assert.ok(order.indexOf('analyze-requirements') < order.indexOf('review-code-spec'));
  const requirements = await readFile(join(h.paths.storyDir(KEY), 'requirements.md'), 'utf8');
  assert.match(requirements, /REQ-077/);
  const input = h.units.inputs.find((entry) => entry.promptId === 'review-code-spec');
  assert.ok((input?.contextFiles ?? []).some((file) => file.name === 'requirements.md' && String(file.content).includes('REQ-077')));
  assert.equal(host.createdReviews(REPO, 1).length, 1);
});
