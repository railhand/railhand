import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { FakeCodeHost, FakeIssueTracker, runGit, tempDir } from '@railhand/core-testkit';
import { saveDelivery } from '../../src/actions/delivery.ts';
import { observeParts } from '../../src/engine/observe-parts.ts';
import { workPaths } from '../../src/work/layout.ts';
import { buildPartRecord, buildRecord } from '../builders.ts';

const REPO = { hostId: 'github', owner: 'yourcompany', name: 'sample' };

test('observe reads the bot review of a pull request only when the code host asks the bot for reviews', async (t) => {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'remote'), hostId: 'github' });
  const work = await tempDir(t);
  await runGit(['clone', host.bareRepoPath(REPO), work]);
  await runGit(['checkout', '-b', 'ai/x'], { cwd: work });
  await runGit(['commit', '--allow-empty', '-m', 'x'], { cwd: work });
  await runGit(['push', 'origin', 'ai/x'], { cwd: work });
  await host.openDraftPullRequest(REPO, { title: 'x', body: 'x', head: 'ai/x', base: 'main' });
  let reads = 0;
  const latest = host.latestBotReview.bind(host);
  host.latestBotReview = (repo, number, after) => {
    reads += 1;
    return latest(repo, number, after);
  };
  const paths = workPaths(root);
  const record: StoryRecord = buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, subTaskKey: 'TASK-0001-01', state: 'PR_REVIEW', pr: { number: 1, url: 'https://github.yourcompany.example/yourcompany/sample/pull/1' } })] });
  await saveDelivery(paths.subTaskDir(record.key, 'TASK-0001-01'), (old) => ({ ...old, pushedAt: '2026-10-28T09:00:00.000Z' }));
  const deps = (botReviewer: 'copilot' | 'none') => ({ paths, tracker: new FakeIssueTracker(), codeHost: () => host, hostFacts: () => ({ botReviewer, reviewers: [], reviewerTeams: [] }) });
  await observeParts(deps('none'), record);
  assert.equal(reads, 0);
  await observeParts(deps('copilot'), record);
  assert.equal(reads, 1);
});
