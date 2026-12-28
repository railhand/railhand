import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Clock, RepoRef } from '@railhand/core-api';
import { ActionExecutor, Masker, RunLog, readSpecLinks, workPaths } from '@railhand/core-engine';
import type { Action, ExecutorServices, StepFailure } from '@railhand/core-engine';
import { FakeCodeHost, FakeNotifier, FakeStateStore, buildPartRecord, buildStoryRecord, buildSubTaskInput, fixedClock, tempDir, testModuleContext } from '@railhand/core-testkit';
import provider from '@railhand/markdown';

const KEY = 'TASK-0001';
const REPO: RepoRef = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
const STORY = '---\nstatus: ready\ntype: feature\ntitle: Add endpoint\n---\n## Goal\nDo it.\n';
const LINK_LINES = ['- Sub-task: TASK-0001-01', '- Story: TASK-0001', '- Spec part: TASK-0001, part 1'];
const PART = { number: 1, title: 'Add endpoint', slug: 'add-endpoint', content: '# Part 1\n' };
const SPEC_PART = { ...PART, delivers: 'The endpoint', requirementIds: ['REQ-001'], acceptanceCriteriaIds: ['AC-001.1'], testCaseIds: ['TC-001'], dependsOn: [] };

/** The real `markdown` module on a new folder, with the story file and its first sub-task. */
async function markdownAdapters(markdownDir: string, workDir: string, clock: Clock) {
  const storyDir = join(markdownDir, 'stories', KEY);
  await mkdir(storyDir, { recursive: true });
  await writeFile(join(storyDir, 'story.md'), STORY);
  const config = provider.configSchema.parse({ markdown: { dir: markdownDir, keyPrefix: 'TASK', pollSeconds: 60, archiveAfterDays: 30, owner: 'jdoe' } });
  const instance = await provider.create(config, await testModuleContext({ moduleId: 'markdown', clock, dataDir: workDir }));
  const tracker = instance.adapters.find((entry) => entry.port === 'IssueTracker')?.adapter;
  const docs = instance.adapters.find((entry) => entry.port === 'DocsStore')?.adapter;
  assert.ok(tracker !== undefined && docs !== undefined);
  await tracker.upsertSubTask(KEY, buildSubTaskInput(1, { title: '[AI] 01 Add endpoint' }));
  return { tracker, docs };
}

async function storyState(): Promise<FakeStateStore> {
  const part = buildPartRecord({ number: 1, title: '[AI] 01 Add endpoint', slug: 'add-endpoint', state: 'CODING', branch: 'ai/task-0001-01-add-endpoint' });
  const state = new FakeStateStore();
  await state.save(buildStoryRecord({ key: KEY, state: 'IMPLEMENTING', repository: 'github:yourcompany/sample', parts: [part] }));
  return state;
}

/** The services that the three actions of this test do not use. Only a failure of an action is kept. */
function servicesOf(failures: StepFailure[]): ExecutorServices {
  const unused = (): Promise<never> => Promise.reject(new Error('not used in this test'));
  return {
    units: { run: unused },
    gates: { run: unused },
    knowledge: { prepare: unused, answer: unused },
    failures: {
      report: (failure) => {
        failures.push(failure);
      },
    },
  };
}

/** The real executor with the real `markdown` module and a fake code host. */
async function setup(t: TestContext) {
  const [workDir, markdownDir, remoteDir] = [await tempDir(t), await tempDir(t), await tempDir(t)];
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const host = await FakeCodeHost.create({ dir: remoteDir, hostId: 'github', clock });
  const { tracker, docs } = await markdownAdapters(markdownDir, workDir, clock);
  const failures: StepFailure[] = [];
  const executor = new ActionExecutor(
    { tracker, docs, notifier: new FakeNotifier(), codeHost: (id) => (id === 'github' ? host : undefined) },
    servicesOf(failures),
    await storyState(),
    (key) => new RunLog(workPaths(workDir).runLog(key), { clock, masker: new Masker() }),
    clock,
    { workDir },
  );
  const run = async (action: Action): Promise<void> => {
    await executor.execute([action]);
    assert.deepEqual(failures, []);
  };
  return { workDir, markdownDir, host, tracker, run };
}

/** The body of the one pull request, after a check that it has the safe links and no folder of the run. */
function cleanBody(host: FakeCodeHost, folders: readonly string[]): string {
  const body = host.pullRequests(REPO)[0]?.body ?? '';
  const lines = body.split('\n');
  for (const line of ['## Links', ...LINK_LINES, '## Gate report']) assert.ok(lines.includes(line), line);
  for (const folder of folders) assert.ok(!body.includes(folder), 'no local folder in the body');
  return body;
}

test('TC-362 the markdown module gives a pull request body without local paths and keeps its local links', async (t) => {
  const { workDir, markdownDir, host, tracker, run } = await setup(t);
  await run({ kind: 'write-spec-files', storyKey: KEY, spec: { index: '# Spec\n', parts: [SPEC_PART], assumptions: [], questions: [] } });
  await run({ kind: 'publish-spec', storyKey: KEY, spec: { index: '# Spec\n', parts: [PART] }, idempotencyKey: 'publish-1' });
  const open = { kind: 'open-or-update-pr' as const, storyKey: KEY, part: 1, openComments: [] };
  await run({ ...open, text: { title: 'Add endpoint', body: 'This adds the health endpoint.' }, warnings: [], idempotencyKey: 'pr-1' });

  assert.equal(host.calls.of('openDraftPullRequest').length, 1);
  assert.equal(host.calls.of('updatePullRequest').length, 0);
  cleanBody(host, [markdownDir, workDir]);
  for (const key of [`${KEY}-01`, KEY]) assert.ok((await tracker.readIssue(key)).url?.includes(markdownDir), key);
  const links = await readSpecLinks(workPaths(workDir).storyDir(KEY));
  assert.ok(links?.parts[0]?.link.includes(markdownDir));

  const warning = 'Bot review skipped: botReviewer is none.';
  await run({ ...open, text: { title: 'Add endpoint', body: 'Updated description.' }, warnings: [warning], idempotencyKey: 'pr-2' });
  assert.equal(host.calls.of('updatePullRequest').length, 1);
  const updated = cleanBody(host, [markdownDir, workDir]);
  assert.match(updated, /^Updated description\./);
  assert.ok(updated.split('\n').includes(`- ${warning}`));
});
