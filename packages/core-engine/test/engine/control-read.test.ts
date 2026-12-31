import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createControlApi } from '../../src/engine/control.ts';
import type { StepFailure } from '../../src/engine/services.ts';
import { openFailureRecord, updateFailureRecord } from '../../src/lead/records.ts';
import { recordProcessCrash } from '../../src/lead/crash.ts';
import { RunLog } from '../../src/log/run-log.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import { buildPartRecord } from '../builders.ts';
import type { EngineHarness } from './helpers.ts';

const SECOND_KEY = 'TASK-0002';

function logOf(h: EngineHarness, key: string | undefined): RunLog {
  return new RunLog(key === undefined ? h.paths.processLog : h.paths.runLog(key), { clock: h.clock, masker: h.orch.engine.masker });
}

function failureOf(unitId: string, storyKey: string, patch: Partial<StepFailure> = {}): StepFailure {
  return { storyKey, unitId, step: 'implement-part', state: 'CODING', kind: 'transient', message: 'The agent stopped, token ghp_abcdefghijklmnopqrstuvwxyz0123456789', system: 'agent', logExcerpt: 'last lines', time: '2026-10-28T10:00:00.000Z', ...patch };
}

async function addFailure(h: EngineHarness, unit: string, key: string, status: 'retrying' | 'resolved' = 'retrying'): Promise<string> {
  const log = logOf(h, key);
  const id = await openFailureRecord(log, failureOf(unit, key), { status: 'retrying', attempt: 1 });
  if (status === 'resolved') await updateFailureRecord(log, id, 'resolved', { reason: 'unit ended well' });
  return id;
}

test('listStories gives the facts of each story and filters by owner and attention', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, title: 'Part one', state: 'CODING', subTaskKey: 'TASK-0001-01', pr: { number: 7, url: 'https://github.yourcompany.example/o/r/pull/7' } })] }));
  await h.addStory(buildRecord('SPEC_REVIEW', { key: SECOND_KEY, owner: 'other', pullRequestUrl: 'https://github.yourcompany.example/o/r/pull/9' }));
  const control = createControlApi(h.orch);
  const all = await control.listStories({});
  assert.deepEqual(all.map((story) => story.key), ['TASK-0001', SECOND_KEY]);
  const first = all[0];
  assert.equal(first?.title, 'Add a health endpoint');
  assert.equal(first.state, 'IMPLEMENTING');
  assert.equal(first.attention, false);
  assert.match(first.actsNext, /AI/);
  assert.deepEqual(first.pullRequestUrls, ['https://github.yourcompany.example/o/r/pull/7']);
  assert.deepEqual(first.parts.map((part) => [part.number, part.state, part.subTaskKey]), [[1, 'CODING', 'TASK-0001-01']]);
  assert.equal(first.openFailures, 0);
  assert.equal(all[1]?.attention, true);
  assert.match(all[1].actsNext, /person/i);
  assert.deepEqual((await control.listStories({ owner: 'other' })).map((story) => story.key), [SECOND_KEY]);
  assert.deepEqual((await control.listStories({ attention: true })).map((story) => story.key), [SECOND_KEY]);
  await h.orch.stop();
});

test('a blocked story shows the reason and the report, and a story with a part that waits for a person needs attention', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'IMPLEMENTING', history: [{ time: '2026-10-27T09:00:00.000Z', to: 'BLOCKED', reason: 'the plan has a problem' }], parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING' })] }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: SECOND_KEY, parts: [buildPartRecord({ number: 1, state: 'HUMAN_REVIEW' })] }));
  const id = await addFailure(h, 'TASK-0001-01:implement-part:1', 'TASK-0001');
  await updateFailureRecord(logOf(h, 'TASK-0001'), id, 'blocked', { decision: 'block', reason: 'it failed 3 times', report: 'Report: the agent cannot build the project' });
  const stories = await createControlApi(h.orch).listStories({});
  const blocked = stories.find((story) => story.key === 'TASK-0001');
  assert.equal(blocked?.attention, true);
  assert.equal(blocked.updated, '2026-10-27T09:00:00.000Z');
  assert.match(blocked.blockReason ?? '', /3 times|plan has a problem|failed/);
  assert.match(blocked.report ?? '', /cannot build/);
  assert.equal(blocked.parts[0]?.state, 'BLOCKED');
  assert.ok(blocked.parts[0].blockReason !== undefined);
  assert.equal(stories.find((story) => story.key === SECOND_KEY)?.attention, true);
  await h.orch.stop();
});

test('the queue lists the ready units in the order of the Team Lead with a reason, and a story shows its place', async (t) => {
  const h = await makeEngine(t, { config: { killSwitch: true } });
  await h.addStory(buildRecord('ANALYZING'));
  await h.addStory(buildRecord('ANALYZING', { key: SECOND_KEY, priority: 1 }));
  const control = createControlApi(h.orch);
  assert.deepEqual(await control.queue(), []);
  await h.orch.tick({ poll: false });
  const queue = await control.queue();
  assert.ok(queue.length >= 2);
  assert.deepEqual(queue.map((entry) => entry.position), queue.map((_, index) => index + 1));
  assert.equal(queue[0]?.storyKey, SECOND_KEY);
  assert.match(queue[0].reason, /tier/);
  const stories = await control.listStories({});
  assert.equal(stories.find((story) => story.key === SECOND_KEY)?.queue?.position, 1);
  assert.equal(stories.find((story) => story.key === 'TASK-0001')?.queue?.position, 2);
  await h.orch.stop();
});

test('listFailures filters by open, story and time, newest first, and masks the message', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING'));
  await h.addStory(buildRecord('IMPLEMENTING', { key: SECOND_KEY }));
  await addFailure(h, 'TASK-0001:a:1', 'TASK-0001', 'resolved');
  h.clock.advance(3_600_000 * 30);
  const open = await addFailure(h, 'TASK-0002:b:1', SECOND_KEY);
  h.clock.advance(1000);
  await addFailure(h, 'TASK-0001:c:1', 'TASK-0001');
  const control = createControlApi(h.orch);
  const all = await control.listFailures({});
  assert.equal(all.length, 3);
  assert.deepEqual(all.map((record) => record.time), [...all.map((record) => record.time)].sort().reverse());
  assert.equal((await control.listFailures({ open: true })).length, 2);
  assert.deepEqual((await control.listFailures({ story: SECOND_KEY })).map((record) => record.id), [open]);
  assert.equal((await control.listFailures({ sinceHours: 24 })).length, 2);
  assert.doesNotMatch(JSON.stringify(all), /ghp_abc/);
  assert.equal('logExcerpt' in (all[0] ?? {}), false);
  const stories = await control.listStories({});
  assert.equal(stories.find((story) => story.key === 'TASK-0001')?.openFailures, 1);
  await h.orch.stop();
});

test('TC-840 a record with the status blocked is open while its story is blocked or has a blocked part', async (t) => {
  const h = await makeEngine(t);
  const third = 'TASK-0003';
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'IMPLEMENTING' }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: SECOND_KEY, parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING' })] }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: third }));
  for (const [unit, key] of [['TASK-0001:a:1', 'TASK-0001'], ['TASK-0002:a:1', SECOND_KEY], ['TASK-0003:a:1', third]] as const) {
    const id = await addFailure(h, unit, key);
    await updateFailureRecord(logOf(h, key), id, 'blocked', { decision: 'block', reason: 'it failed 3 times' });
  }
  const control = createControlApi(h.orch);
  assert.equal((await control.listFailures({})).length, 3);
  assert.deepEqual((await control.listFailures({ open: true })).map((record) => record.storyKey).sort(), ['TASK-0001', SECOND_KEY]);
  const stories = await control.listStories({});
  assert.deepEqual(stories.map((story) => [story.key, story.openFailures]), [['TASK-0001', 1], [SECOND_KEY, 1], [third, 0]]);
  await h.orch.stop();
});

test('TC-847 the records of a DONE and of a CANCELLED story are never open and stay in the history', async (t) => {
  const h = await makeEngine(t);
  const third = 'TASK-0003';
  await h.addStory(buildRecord('DONE', { parts: [buildPartRecord({ number: 1, state: 'DONE' })] }));
  await h.addStory(buildRecord('CANCELLED', { key: SECOND_KEY }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: third }));
  for (const key of ['TASK-0001', SECOND_KEY]) {
    for (const status of ['retrying', 'waiting', 'blocked'] as const) {
      const id = await addFailure(h, `${key}:${status}:1`, key);
      await updateFailureRecord(logOf(h, key), id, status);
    }
  }
  const current = await addFailure(h, `${third}:a:1`, third);
  const control = createControlApi(h.orch);
  assert.deepEqual((await control.listFailures({ open: true })).map((record) => record.id), [current]);
  assert.equal((await control.listFailures({})).length, 7);
  assert.deepEqual((await control.listStories({})).map((story) => [story.key, story.openFailures]), [[third, 1]]);
  await h.orch.stop();
});

/** Writes a record with the status `blocked` for a story or for one of its parts. */
async function addBlocked(h: EngineHarness, unit: string, key: string, partNumber?: number): Promise<string> {
  const log = logOf(h, key);
  const id = await openFailureRecord(log, failureOf(unit, key, partNumber === undefined ? {} : { partNumber }), { status: 'blocked', attempt: 1 });
  await updateFailureRecord(log, id, 'blocked', { decision: 'block', reason: 'it failed 3 times' });
  return id;
}

test('TC-848 after a resume only the record of the new block is open, for a story and for a part', async (t) => {
  const h = await makeEngine(t);
  const now = (): string => h.clock.now().toISOString();
  const storyBlock = { time: now(), from: 'IMPLEMENTING' as const, to: 'BLOCKED' as const, reason: 'first' };
  const parts = (first: 'BLOCKED' | 'CODING') => [buildPartRecord({ number: 1, state: first, stateBefore: 'CODING' }), buildPartRecord({ number: 2, state: 'CODING' })];
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'IMPLEMENTING', history: [storyBlock] }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: SECOND_KEY, parts: parts('BLOCKED') }));
  await addBlocked(h, 'TASK-0001:write-spec:1', 'TASK-0001');
  await addBlocked(h, 'TASK-0002-01:implement-part:1', SECOND_KEY, 1);
  await addBlocked(h, 'TASK-0002-02:implement-part:1', SECOND_KEY, 2);

  h.clock.advance(60_000);
  const resume = { time: now(), from: 'BLOCKED' as const, to: 'IMPLEMENTING' as const, reason: 'resume' };
  await h.state.save(buildRecord('IMPLEMENTING', { history: [storyBlock, resume] }));
  for (const part of [1, 2]) await logOf(h, SECOND_KEY).append({ kind: 'part-state', storyKey: SECOND_KEY, part, to: 'CODING', reason: 'resume' });
  await h.state.save(buildRecord('IMPLEMENTING', { key: SECOND_KEY, parts: parts('CODING') }));
  const control = createControlApi(h.orch);
  assert.deepEqual(await control.listFailures({ open: true }), []);

  h.clock.advance(60_000);
  await h.state.save(buildRecord('BLOCKED', { stateBefore: 'IMPLEMENTING', history: [storyBlock, resume, { ...storyBlock, time: now(), reason: 'second' }] }));
  await h.state.save(buildRecord('IMPLEMENTING', { key: SECOND_KEY, parts: parts('BLOCKED') }));
  const second = [await addBlocked(h, 'TASK-0001:write-spec:2', 'TASK-0001'), await addBlocked(h, 'TASK-0002-01:implement-part:2', SECOND_KEY, 1)];
  assert.deepEqual((await control.listFailures({ open: true })).map((record) => record.id).sort(), [...second].sort());
  assert.deepEqual((await control.listStories({})).map((story) => [story.key, story.openFailures]), [['TASK-0001', 1], [SECOND_KEY, 1]]);
  await h.orch.stop();
});

test('listFailures gives at most 200 records', async (t) => {
  const h = await makeEngine(t);
  for (let index = 0; index < 205; index += 1) await addFailure(h, `TASK-0001:u${String(index)}:1`, 'TASK-0001');
  assert.equal((await createControlApi(h.orch).listFailures({})).length, 200);
  await h.orch.stop();
});

test('getFailure gives the log excerpt, the history, a log path and masked text, and undefined for an unknown ID', async (t) => {
  const h = await makeEngine(t);
  const id = await addFailure(h, 'TASK-0001:a:1', 'TASK-0001');
  await updateFailureRecord(logOf(h, 'TASK-0001'), id, 'waiting', { decision: 'retry', reason: 'transient' });
  const control = createControlApi(h.orch);
  const details = await control.getFailure(id);
  assert.equal(details?.status, 'waiting');
  assert.equal(details.logExcerpt, 'last lines');
  assert.equal(details.history.length, 2);
  assert.equal(details.logPath, h.paths.runLog('TASK-0001'));
  assert.doesNotMatch(JSON.stringify(details), /ghp_abc/);
  assert.equal(await control.getFailure('F-unknown'), undefined);
  const processId = await openFailureRecord(logOf(h, undefined), failureOf('process', 'process', { step: 'process', kind: 'unknown', message: 'x' }), { status: 'blocked', attempt: 1 });
  assert.equal((await control.getFailure(processId))?.logPath, h.paths.processLog);
  await h.orch.stop();
});

test('status gives the start, the uptime, the kill switch, the breakers, the module checks, the last polls and the last crash', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch, { moduleChecks: [{ module: 'markdown', ok: true, message: 'ready' }, { module: 'github', ok: false, message: 'token missing' }] });
  h.clock.advance(90_000);
  let status = await control.status();
  assert.equal(status.startedAt, '2026-10-28T10:00:00.000Z');
  assert.equal(status.uptimeSeconds, 90);
  assert.equal(status.killSwitch, false);
  assert.deepEqual(status.breakers, []);
  assert.deepEqual(status.moduleChecks.map((check) => [check.module, check.ok, check.message]), [['markdown', true, 'ready'], ['github', false, 'token missing']]);
  assert.equal(status.moduleChecks[0]?.checkedAt, '2026-10-28T10:00:00.000Z');
  assert.equal(status.lastCrash, undefined);
  assert.deepEqual(status.lastPolls, []);
  await h.orch.tick();
  h.orch.engine.breakers.apply({ system: 'github', failures: 3, status: 'open', since: '2026-10-28T10:01:00.000Z' });
  await recordProcessCrash(logOf(h, undefined), { schemaVersion: 1, pid: 41, startedAt: '2026-10-28T08:00:00.000Z', heartbeatAt: '2026-10-28T09:59:00.000Z' }, ['TASK-0001:a:1']);
  h.orch.setKillSwitch(true);
  status = await control.status();
  assert.equal(status.killSwitch, true);
  assert.deepEqual(status.breakers, [{ system: 'github', open: true, since: '2026-10-28T10:01:00.000Z', failures: 3 }]);
  assert.equal(status.lastPolls[0]?.ok, true);
  assert.equal(status.lastPolls[0].time, '2026-10-28T10:01:30.000Z');
  assert.deepEqual(status.lastCrash, { time: '2026-10-28T10:01:30.000Z', heartbeat: '2026-10-28T09:59:00.000Z', units: ['TASK-0001:a:1'] });
  await h.orch.stop();
});

test('TC-367 a broken links.json of one story does not break the story list of the web page', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('SPEC_REVIEW'));
  await mkdir(join(h.paths.storyDir('TASK-0001'), 'spec'), { recursive: true });
  await writeFile(join(h.paths.storyDir('TASK-0001'), 'spec', 'links.json'), '{"root":');
  const stories = await createControlApi(h.orch).listStories({});
  assert.deepEqual(stories.map((story) => [story.key, story.specUrl]), [['TASK-0001', undefined]]);
  await h.orch.stop();
});
