import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PartRecord } from '@railhand/core-api';
import { buildSubTaskInput, runGit, tempDir } from '@railhand/core-testkit';
import { saveOutcome } from '../../src/actions/outcomes.ts';
import { buildPartRecord, KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

const REPO = { hostId: 'github', owner: 'yourcompany', name: 'sample' };
const SUB_1 = 'TASK-0001-01';
const SUB_2 = 'TASK-0001-02';

const stateOf = async (h: EngineHarness): Promise<string | undefined> => (await h.state.load(KEY))?.state;
const partStates = async (h: EngineHarness): Promise<string[]> => (await h.state.load(KEY))?.parts.map((part) => part.state) ?? [];
const reports = (h: EngineHarness): string => h.notifier.ofKind('blocked').map((notice) => notice.report ?? '').join('\n');

async function writeStateFile(dir: string, name: string, content: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), content);
}

/** An open pull request of the part branch, so the tick can read the facts of part 1. */
async function openPr(t: TestContext, h: EngineHarness): Promise<void> {
  const work = await tempDir(t);
  await runGit(['clone', h.host.bareRepoPath(REPO), work]);
  await runGit(['checkout', '-b', 'ai/task-0001-01'], { cwd: work });
  await runGit(['commit', '--allow-empty', '-m', 'x'], { cwd: work });
  await runGit(['push', 'origin', 'ai/task-0001-01'], { cwd: work });
  await h.host.openDraftPullRequest(REPO, { title: 'x', body: 'x', head: 'ai/task-0001-01', base: 'main' });
}

/** A story in `IMPLEMENTING` with a blocked part that has a pull request, and a part that waits for its plan review. */
async function twoParts(t: TestContext): Promise<EngineHarness> {
  const h = await makeEngine(t);
  await openPr(t, h);
  const blocked: Partial<PartRecord> = { number: 1, state: 'BLOCKED', stateBefore: 'PR_REVIEW', subTaskKey: SUB_1, branch: 'ai/task-0001-01', pr: { number: 1, url: 'https://github.yourcompany.example/yourcompany/sample/pull/1' } };
  const parts = [buildPartRecord(blocked), buildPartRecord({ number: 2, state: 'PLAN_REVIEW', subTaskKey: SUB_2 })];
  await h.addStory(buildRecord('IMPLEMENTING', { repository: 'github:yourcompany/sample', parts }));
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(2));
  return h;
}

test('TC-386 a broken delivery.json and tasks.json block the story with a notification that names them, and resume and cancel still work', async (t) => {
  const h = await twoParts(t);
  await writeStateFile(h.paths.subTaskDir(KEY, SUB_1), 'delivery.json', '{"headSha":');
  await writeStateFile(h.paths.subTaskDir(KEY, SUB_2), 'tasks.json', '[{"id":');
  const report = await h.orch.tick();
  assert.deepEqual([report.unreadable, report.broken], [[], []]);
  assert.equal(await stateOf(h), 'BLOCKED');
  assert.equal(h.notifier.ofKind('blocked').length, 1);
  assert.match(reports(h), /The files TASK-0001-01\/delivery\.json, TASK-0001-02\/tasks\.json of the story cannot be read/);
  assert.ok(!reports(h).includes(h.workDir), 'no path of this computer goes to the tracker or a notifier');
  await h.orch.signal('resume', KEY);
  const resumed = await h.orch.tick();
  assert.deepEqual(resumed.failedStories, []);
  await h.orch.finish();
  assert.equal(await stateOf(h), 'BLOCKED', 'the files are still broken');
  assert.equal((await partStates(h))[0], 'BLOCKED', 'a part with a broken delivery.json is not resumed');
  await h.orch.signal('cancel', KEY);
  const cancelled = await h.orch.tick();
  assert.deepEqual(cancelled.failedStories, []);
  assert.equal(await stateOf(h), 'CANCELLED');
  assert.deepEqual(await partStates(h), ['CANCELLED', 'CANCELLED']);
  assert.equal((await h.host.listReviews(REPO, 1)).length, 1, 'the open pull request gets the cancel comment');
});

test('TC-387 a broken outcome file blocks the story, cancel works, and after the repair a resume uses the good outcomes', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('SPEC_DRAFTING'));
  const dir = join(h.paths.storyDir(KEY), 'outcomes');
  const failure = { storyKey: KEY, unitId: `${KEY}:write-spec:1`, step: 'write-spec', state: 'SPEC_DRAFTING', kind: 'agent' as const, message: 'x', time: h.clock.now().toISOString() };
  await saveOutcome(h.paths.storyDir(KEY), { id: failure.unitId, step: 'unit', ok: false, promptId: 'write-spec', round: 1, failure }, h.clock.now());
  await writeStateFile(dir, '000002-broken.json', '{"id":');
  await h.orch.tick();
  assert.equal(await stateOf(h), 'BLOCKED');
  assert.match(reports(h), /The file outcomes\/000002-broken\.json of the story cannot be read\. Repair the file, then resume\./);
  assert.ok(!(await h.state.load(KEY))?.handled.commentIds.includes(failure.unitId), 'an outcome is not used while a file is broken');
  await h.orch.tick();
  assert.equal(h.notifier.ofKind('blocked').length, 1, 'a blocked story is not reported again');
  await rm(join(dir, '000002-broken.json'));
  await h.orch.signal('resume', KEY);
  await h.orch.tick();
  assert.equal(await stateOf(h), 'SPEC_DRAFTING');
  await writeStateFile(dir, '000002-broken.json', '{"id":');
  await h.orch.signal('cancel', KEY);
  await h.orch.tick();
  assert.equal(await stateOf(h), 'CANCELLED');
});

test('TC-388 after the repair of delivery.json one resume brings back the story and its blocked part', async (t) => {
  const h = await twoParts(t);
  const dir = h.paths.subTaskDir(KEY, SUB_1);
  await writeStateFile(dir, 'delivery.json', '[]');
  await h.orch.tick();
  assert.equal(await stateOf(h), 'BLOCKED');
  await writeStateFile(dir, 'delivery.json', '{}');
  await h.orch.signal('resume', KEY);
  await h.orch.tick();
  assert.equal(await stateOf(h), 'IMPLEMENTING');
  assert.notEqual((await partStates(h))[0], 'BLOCKED');
});
