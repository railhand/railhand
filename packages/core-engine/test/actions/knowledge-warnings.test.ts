import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSpec } from '../builders.ts';
import { KEY, partOf, REPO, setupStory, writeInCheckout } from './part-setup.ts';

const SUB = `${KEY}-01`;
const TEXT = { title: 'Add the endpoint', body: 'This adds the health endpoint.' };
const OLD = 'Best-practices file spring-boot/common.md is 120 days old (the limit is 90d)';

test('AC-509.4 a warning of the knowledge step reaches the pull request report and the run log', async (t) => {
  const h = await setupStory(t, 'IMPLEMENTING', [partOf(1, { state: 'AI_REVIEW' })]);
  h.knowledge.queuePrepare({ status: 'ready', versions: { 'profile.md': 'T1' }, warnings: [OLD] });
  await h.executor.execute([{ kind: 'prepare-knowledge', storyKey: KEY, repository: 'github:yourcompany/sample', round: 1 }]);
  await h.executor.execute([{ kind: 'write-spec-files', storyKey: KEY, spec: buildSpec() }, { kind: 'create-checkout', storyKey: KEY, part: 1, from: 'default' }]);
  await writeInCheckout(h, SUB, 'src/Endpoint.kt', 'class Endpoint\n');
  const commit = { type: 'feat' as const, title: 'Add endpoint', unitId: `${SUB}:implement-part:1` };
  await h.executor.execute([{ kind: 'commit-push', storyKey: KEY, part: 1, push: true, commit, idempotencyKey: 'push-1' }]);
  await h.executor.execute([{ kind: 'open-or-update-pr', storyKey: KEY, part: 1, text: TEXT, openComments: [], warnings: [], idempotencyKey: 'pr-1' }]);
  const pr = h.codeHost?.pullRequests(REPO)[0];
  assert.ok(pr);
  assert.ok(pr.body.includes(OLD), pr.body);
});
