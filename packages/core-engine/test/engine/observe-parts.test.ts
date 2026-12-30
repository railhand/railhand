import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StoryRecord } from '@railhand/core-api';
import { buildStartRequest, FakeCodeHost, FakeDocsStore, FakeIssueTracker, runGit, tempDir } from '@railhand/core-testkit';
import { saveDelivery } from '../../src/actions/delivery.ts';
import { observeStory } from '../../src/engine/observe.ts';
import { observeParts } from '../../src/engine/observe-parts.ts';
import { readOverridePaths } from '../../src/engine/override-paths.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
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
  const deps = (botReviewer: 'copilot' | 'none') => ({ paths, tracker: new FakeIssueTracker(), codeHost: () => host, hostFacts: () => ({ botReviewer, reviewers: [], reviewerTeams: [] }), mask: (text: string) => text });
  await observeParts(deps('none'), record);
  assert.equal(reads, 0);
  await observeParts(deps('copilot'), record);
  assert.equal(reads, 1);
});

test('TC-356 observeStory reads generatedPaths from ports when a story has parts', async (t) => {
  const root = await tempDir(t);
  const tracker = new FakeIssueTracker();
  await tracker.acceptStart(buildStartRequest());
  const record: StoryRecord = buildRecord('PLANNING', { repository: 'github:yourcompany/sample', parts: [buildPartRecord({ number: 1, subTaskKey: 'TASK-0001-01', state: 'PLAN_REVIEW' })] });
  const observed = await observeStory(
    record,
    {
      paths: workPaths(root),
      tracker,
      docs: new FakeDocsStore(),
      codeHost: () => undefined,
      mask: (text) => text,
      hostFacts: () => ({ botReviewer: 'none', reviewers: [], reviewerTeams: [] }),
      generatedPaths: () => Promise.resolve(['build/']),
    },
    new Date('2026-10-28T10:00:00Z'),
  );
  assert.deepEqual(observed.observation.generatedPaths, ['build/']);
});

test('TC-868 the log of a failed CI check is masked before it goes to the workflow', async (t) => {
  const root = await tempDir(t);
  const host = await FakeCodeHost.create({ dir: join(root, 'remote'), hostId: 'github' });
  const work = await tempDir(t);
  await runGit(['clone', host.bareRepoPath(REPO), work]);
  await runGit(['checkout', '-b', 'ai/x'], { cwd: work });
  await runGit(['commit', '--allow-empty', '-m', 'x'], { cwd: work });
  await runGit(['push', 'origin', 'ai/x'], { cwd: work });
  await host.openDraftPullRequest(REPO, { title: 'x', body: 'x', head: 'ai/x', base: 'main' });
  const { headSha } = await host.readPullRequest(REPO, 1);
  host.setChecks(headSha, [{ id: 'c1', name: 'build', status: 'completed', conclusion: 'failure', source: 'check-run' }]);
  host.setCheckLog('c1', 'error: request with tok-3f9a1c7e5b2d8a4f was refused');
  const record = buildRecord('IMPLEMENTING', { repository: 'github:yourcompany/sample', parts: [buildPartRecord({ number: 1, subTaskKey: 'TASK-0001-01', state: 'PR_REVIEW', pr: { number: 1, url: 'https://github.yourcompany.example/yourcompany/sample/pull/1' } })] });
  const hostFacts = () => ({ botReviewer: 'none' as const, reviewers: [], reviewerTeams: [] });
  const mask = (text: string): string => text.replaceAll('tok-3f9a1c7e5b2d8a4f', '***');
  const observed = await observeParts({ paths: workPaths(root), tracker: new FakeIssueTracker(), codeHost: () => host, hostFacts, mask }, record);
  assert.deepEqual(observed[1]?.checkLogs, { c1: 'error: request with *** was refused' });
});

test('a broken tasks.json is an error that names the file, and never a part without a plan', async (t) => {
  const paths = workPaths(await tempDir(t));
  const record: StoryRecord = buildRecord('PLANNING', { parts: [buildPartRecord({ number: 1, subTaskKey: 'TASK-0001-01', state: 'PLAN_REVIEW' })] });
  const dir = paths.subTaskDir(record.key, 'TASK-0001-01');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'plan.md'), '# Plan\n');
  await writeFile(join(dir, 'tasks.json'), '[{"id":');
  const deps = { paths, tracker: new FakeIssueTracker(), codeHost: () => undefined, hostFacts: () => ({ botReviewer: 'none' as const, reviewers: [], reviewerTeams: [] }), mask: (text: string) => text };
  await assert.rejects(observeParts(deps, record), /tasks\.json is not valid JSON/);
});

test('an overrides.md that cannot be read is an error, so its protected paths are never dropped without a word', async (t) => {
  const workDir = await tempDir(t);
  assert.deepEqual(await readOverridePaths(workDir, 'sample'), []);
  // A folder where the file should be: the read fails with an error that is not "not found".
  await mkdir(join(knowledgeDirOf(workDir, 'sample'), 'overrides.md'), { recursive: true });
  await assert.rejects(readOverridePaths(workDir, 'sample'), { code: 'EISDIR' });
});
