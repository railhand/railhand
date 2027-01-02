import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { buildStartRequest } from '@railhand/core-testkit';
import { readRunLog } from '../../src/log/run-log.ts';
import { readFailureRecords } from '../../src/lead/records.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { buildPartRecord, KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';

async function request(h: Awaited<ReturnType<typeof makeEngine>>, command: string, args: string[]): Promise<void> {
  await writeRequest(h.workDir, { schemaVersion: 1, command, args, user: 'jdoe', time: h.clock.now().toISOString() });
  h.clock.advance(1);
}

async function results(dir: string): Promise<Record<string, unknown>[]> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.json')).sort();
  return Promise.all(names.map(async (name) => JSON.parse(await readFile(join(dir, name), 'utf8')) as Record<string, unknown>));
}

test('a cancel request becomes a signal for the next tick and the story is cancelled', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'ANALYZING' }));
  await request(h, 'cancel', [KEY]);
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load(KEY))?.state, 'CANCELLED');
  assert.equal((await results(h.paths.requestsDoneDir)).length, 1);
});

test('a resume request for a sub-task key reaches the part, and an unknown key goes to failed/', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: `${KEY}-01` })] }));
  await h.tracker.upsertSubTask(KEY, { number: 1, title: 't', description: 'd', state: 'BLOCKED', specHash: 'h', requirementIds: [], dependsOn: [] });
  await request(h, 'resume', [`${KEY}-01`]);
  await request(h, 'resume', ['NOPE-1']);
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load(KEY))?.parts[0]?.state, 'CODING');
  const failed = await results(h.paths.requestsFailedDir);
  assert.equal(failed.length, 1);
  assert.match(String(failed[0]?.reason), /not the key of a story/);
});

test('a start request for a key is accepted by the next tick, and review fails for a tracker without startReview', async (t) => {
  const h = await makeEngine(t);
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0900', title: 'From a request' }));
  assert.match(await h.orch.start('TASK-0900'), /saved for the next tick/);
  assert.equal(h.orch.pendingStarts.length, 1);
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await h.state.load('TASK-0900'))?.key, 'TASK-0900');
  await assert.rejects(() => h.orch.start('NOPE-9'), /not a story file/);
  await assert.rejects(() => h.orch.start(''), /Usage/);
  await assert.rejects(() => h.orch.review('https://github.yourcompany.example/o/r/pull/1'), /cannot make a review request/);
});

test('the tracker start methods of the markdown tracker are used for a file and a review', async (t) => {
  const h = await makeEngine(t);
  const file = join(h.workDir, 'story.md');
  await writeFile(file, '# story');
  Object.assign(h.tracker, { startFromFile: (path: string) => Promise.resolve(`inbox/${basename(path)}`), startReview: (url: string) => Promise.resolve(`inbox/review-${String(url.length)}`) });
  assert.match(await h.orch.start(file), /Story file saved: inbox\/story.md/);
  assert.match(await h.orch.review('https://x/pull/1'), /Review request saved/);
  await request(h, 'review', []);
  await request(h, 'start', ['NOPE-1']);
  await request(h, 'unknown', []);
  await h.orch.tick();
  await h.orch.stop();
  assert.equal((await results(h.paths.requestsFailedDir)).length, 3);
});

test('knowledge requests go to the knowledge command, a missing repository fails the request', async (t) => {
  const h = await makeEngine(t);
  await request(h, 'knowledge refresh', ['unknown-repo']);
  await h.orch.tick();
  await h.orch.stop();
  const failed = await results(h.paths.requestsFailedDir);
  assert.match(String(failed[0]?.reason), /not known/);
  const lines: string[] = [];
  assert.equal(await h.orch.knowledge(['show'], { out: (text) => lines.push(text), err: (text) => lines.push(text) }), 0);
});

test('the story files have Obsidian links, and a deleted story folder is built again with a rebuilt event', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('NEEDS_REFINEMENT', { parts: [buildPartRecord({ number: 1, state: 'PLANNING', subTaskKey: `${KEY}-01` })] }));
  await h.orch.tick();
  await h.orch.stop();
  const story = await readFile(join(h.paths.storyDir(KEY), 'story.md'), 'utf8');
  for (const link of ['[[requirements]]', '[[decisions]]', '[[spec/index]]', `[[${KEY}-01/subtask]]`, '[[../../repos/sample/repository]]']) assert.ok(story.includes(link), link);
  assert.match(await readFile(join(h.paths.subTaskDir(KEY, `${KEY}-01`), 'subtask.md'), 'utf8'), /\[\[\.\.\/story\]\]/);
  assert.match(await readFile(join(h.paths.repoDir('sample'), 'repository.md'), 'utf8'), /\[\[knowledge\/profile\]\]/);
  await rm(h.paths.storyDir(KEY), { recursive: true, force: true });
  const again = await h.restart();
  await again.tick();
  await again.stop();
  assert.equal((await readRunLog(h.paths.runLog(KEY)))[0]?.kind, 'rebuilt');
});

test('TC-725 a stale lock gives a process crash record, a notification, and orphan units that are counted as restarts', async (t) => {
  const h = await makeEngine(t);
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  await mkdir(join(h.paths.storyDir(KEY), 'logs'), { recursive: true });
  await writeFile(h.paths.runLog(KEY), `${JSON.stringify({ kind: 'agent-run', unit: `${KEY}:analyze-requirements:1` })}\n`);
  await h.orch.recordStaleLock({ schemaVersion: 1, pid: 4242, startedAt: '2026-10-28T08:00:00.000Z', heartbeatAt: '2026-10-28T09:30:00.000Z' });
  const crash = readFailureRecords(await readRunLog(h.paths.processLog))[0];
  assert.equal(crash?.what, 'process crash');
  assert.ok(crash.message.includes('2026-10-28T09:30:00.000Z'));
  assert.equal(h.notifier.ofKind('process-crash').length, 1);
  h.units.queue('analyze-requirements', {});
  const report = await h.orch.tick();
  await h.orch.stop();
  assert.deepEqual(report.started, [`${KEY}:analyze-requirements:1`]);
  assert.equal((await h.state.load(KEY))?.counters.restarts[`${KEY}:analyze-requirements:1`], 1);
});

test('lead status shows the queue with tiers and the blocked parts, without a change', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'BLOCKED', subTaskKey: `${KEY}-01` })] }));
  const status = await h.orch.leadStatus();
  assert.deepEqual(status.queue.map((unit) => unit.id), ['TASK-0002:knowledge:1']);
  assert.deepEqual(status.blocked.map((entry) => entry.partNumber), [1]);
  assert.equal(h.knowledge.calls.of('prepare').length, 0);
});

test('the crash handlers are installed once, and the kill switch can be read and set', async (t) => {
  const h = await makeEngine(t);
  const events: string[] = [];
  const proc = { on: (event: string) => events.push(event), exit: () => undefined };
  h.orch.installCrashHandlers(proc);
  h.orch.installCrashHandlers(proc);
  assert.deepEqual(events, ['uncaughtException', 'unhandledRejection']);
  assert.equal(h.orch.killSwitch, false);
  h.orch.setKillSwitch(true);
  await h.orch.settled();
  assert.equal(h.orch.killSwitch, true);
  await h.orch.stop();
});

test('TC-355 resume and cancel refuse DONE and CANCELLED stories and a DONE sub-task with exit code 2', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('CANCELLED', { key: 'TASK-0100' }));
  await h.addStory(buildRecord('DONE', { key: 'TASK-0101' }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: 'TASK-0102', parts: [buildPartRecord({ number: 1, state: 'DONE', subTaskKey: 'TASK-0102-01' })] }));

  await assert.rejects(
    () => h.orch.signal('resume', 'TASK-0100'),
    (error: unknown) => error instanceof Error && error.message.includes('already CANCELLED and cannot be resumed') && (error as { details?: { exitCode?: number } }).details?.exitCode === 2,
  );
  await assert.rejects(
    () => h.orch.signal('resume', 'TASK-0101'),
    (error: unknown) => error instanceof Error && error.message.includes('already DONE and cannot be resumed') && (error as { details?: { exitCode?: number } }).details?.exitCode === 2,
  );
  await assert.rejects(
    () => h.orch.signal('cancel', 'TASK-0100'),
    (error: unknown) => error instanceof Error && error.message.includes('already CANCELLED and cannot be cancelled') && (error as { details?: { exitCode?: number } }).details?.exitCode === 2,
  );
  await assert.rejects(
    () => h.orch.signal('resume', 'TASK-0102-01'),
    (error: unknown) => error instanceof Error && error.message.includes('already DONE and cannot be resumed') && (error as { details?: { exitCode?: number } }).details?.exitCode === 2,
  );

  // Queued request file for a CANCELLED story goes to requests/failed/ with the clear reason
  await request(h, 'resume', ['TASK-0100']);
  await h.orch.tick();
  await h.orch.stop();
  const failed = await results(h.paths.requestsFailedDir);
  assert.equal(failed.length, 1);
  assert.match(String(failed[0]?.reason), /already CANCELLED and cannot be resumed/);
});

test('TC-379 a queued cancel request for a sub-task goes to failed/ with the reason and the story does not change', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: `${KEY}-01` })] }));
  await request(h, 'cancel', [`${KEY}-01`]);
  await h.orch.tick();
  await h.orch.stop();
  const record = await h.state.load(KEY);
  assert.deepEqual([record?.state, record?.parts[0]?.state], ['IMPLEMENTING', 'BLOCKED']);
  assert.equal((await results(h.paths.requestsDoneDir)).length, 0);
  assert.match(String((await results(h.paths.requestsFailedDir))[0]?.reason), /Only a whole story can be cancelled/);
});
