import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { OrchError } from '@railhand/core-api';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { saveOutcome } from '../../src/actions/outcomes.ts';
import { scanRunningUnits } from '../../src/lead/crash.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { buildPartRecord, review, question, KEY } from '../builders.ts';
import { buildRecord, makeEngine } from './helpers.ts';

const REPO = { hostId: 'github', owner: 'yourcompany', name: 'sample' };

test('TC-829 one tick handles the request, observes each story once, reads the code host only for the open PR, and runs both decisions', async (t) => {
  const h = await makeEngine(t);
  const pr = await h.host.openDraftPullRequest(REPO, { title: 't', body: 'b', head: 'ai/task-0001-01', base: 'main' });
  const withPr = buildRecord('IMPLEMENTING', { key: 'TASK-0001', parts: [buildPartRecord({ number: 1, state: 'PR_REVIEW', subTaskKey: 'TASK-0001-01', branch: 'ai/task-0001-01', pr: { number: pr.number, url: pr.url } })] });
  await h.addStory(withPr);
  await h.tracker.upsertSubTask('TASK-0001', buildSubTaskInput(1));
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'check', args: [], user: 'jdoe', time: h.clock.now().toISOString() });
  h.tracker.calls.calls.length = 0;
  h.host.calls.calls.length = 0;
  const report = await h.orch.tick();
  const trackerCalls = h.tracker.calls.of();
  const hostCalls = h.host.calls.of();
  await h.orch.stop();
  assert.deepEqual(report.stories, ['TASK-0001', 'TASK-0002']);
  assert.deepEqual(await readdir(h.paths.requestsDoneDir), [(await readdir(h.paths.requestsDoneDir))[0] ?? '']);
  assert.equal((await readdir(h.paths.requestsDir)).filter((name) => name.endsWith('.json')).length, 0);
  const signalReads = (key: string): number => trackerCalls.filter((call) => call.method === 'readSignals' && call.args[0] === key).length;
  assert.equal(signalReads('TASK-0001'), 1);
  assert.equal(signalReads('TASK-0002'), 1);
  assert.equal(hostCalls.filter((call) => call.method === 'readPullRequest').length, 1);
  assert.deepEqual(report.started, ['TASK-0002:knowledge:1']);
  assert.equal(h.knowledge.calls.of('prepare').length, 1);
});

test('TC-829 a story with a part but without a pull request does not read the code host', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('PLANNING', { parts: [buildPartRecord({ number: 1, state: 'PLANNING', subTaskKey: 'TASK-0001-01' })] }));
  h.host.calls.calls.length = 0;
  await h.orch.tick();
  await h.orch.stop();
  assert.equal(h.host.calls.of('readPullRequest').length, 0);
});

test('TC-702 a unit that ends gives one more tick at once, without a call from outside', async (t) => {
  const h = await makeEngine(t);
  h.knowledge.queuePrepare({ status: 'ready', versions: {} });
  h.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  await h.addStory(buildRecord('ANALYZING'));
  await h.orch.tick();
  const first = h.orch.tickCount;
  await h.orch.settled();
  assert.ok(h.orch.tickCount - first >= 2, `ticks after the first: ${String(h.orch.tickCount - first)}`);
  assert.equal((await h.state.load(KEY))?.state, 'NEEDS_REFINEMENT');
  assert.equal(h.units.calls.of('run').length, 1);
});

test('TC-722 a saved decision is used after a restart: no second advisor call, and the hint is in the next run', async (t) => {
  const h = await makeEngine(t);
  const failed = { storyKey: KEY, unitId: `${KEY}:analyze-requirements:1`, step: 'analyze-requirements', state: 'ANALYZING', kind: 'agent' as const, message: 'The agent stalled', time: h.clock.now().toISOString() };
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  await saveOutcome(h.paths.storyDir(KEY), { id: failed.unitId, step: 'unit', ok: false, promptId: 'analyze-requirements', round: 1, failure: failed }, h.clock.now());
  h.advisor.queue({ action: 'retry-with-hint', reason: 'clear mistake', hint: 'read the file first', report: 'r' });
  await h.orch.tick();
  assert.equal(h.advisor.calls.of('advise').length, 1);
  // The process crashes before the run: the decision is saved but not applied, the failed outcome is not used.
  const saved = await h.state.load(KEY);
  assert.ok(saved !== undefined);
  assert.equal(saved.decisions[0]?.action, 'retry-with-hint');
  saved.handled.commentIds = saved.handled.commentIds.filter((id) => id !== failed.unitId);
  Reflect.deleteProperty(saved.decisions[0], 'applied');
  await h.state.save(saved);
  h.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  const restarted = await h.restart();
  await restarted.tick();
  await restarted.tick();
  await restarted.settled();
  assert.equal(h.advisor.calls.of('advise').length, 1);
  assert.equal(h.units.inputs.at(0)?.variables.leadHint, 'read the file first');
});

test('a unit that runs is not started again by the next tick, and the kill switch stops it without a failure', async (t) => {
  const h = await makeEngine(t);
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  let release: () => void = () => undefined;
  let aborted = false;
  h.options.services = {
    ...h.options.services,
    units: {
      run: (input) =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: false, unitId: `${KEY}:${input.promptId}:${String(input.round)}`, promptId: input.promptId, runDir: '', error: new OrchError('agent', 'stopped', { system: 'agent' }), outcome: 'crashed', costUsd: 0, runs: 1 });
          };
          const stop = (): void => {
            aborted = true;
            release();
          };
          if (input.signal?.aborted === true) stop();
          else input.signal?.addEventListener('abort', stop);
        }),
    },
  };
  const orch = await h.restart();
  const first = await orch.tick();
  assert.deepEqual(first.started, [`${KEY}:analyze-requirements:1`]);
  const second = await orch.tick({ poll: false });
  assert.deepEqual(second.started, []);
  orch.setKillSwitch(true);
  await orch.settled();
  assert.equal(aborted, true);
  assert.equal((await h.state.load(KEY))?.decisions.length, 0);
  assert.equal(orch.engine.running.size, 0);
});

test('a dry run prints one JSON line for each action and writes nothing', async (t) => {
  const out: string[] = [];
  const h = await makeEngine(t, { dryRun: true, out });
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002' }));
  h.tracker.calls.calls.length = 0;
  const report = await h.orch.tick();
  assert.deepEqual(report.started, []);
  assert.ok(out.length > 0);
  for (const line of out) assert.equal(typeof (JSON.parse(line) as { kind: string }).kind, 'string');
  assert.equal(h.knowledge.calls.of('prepare').length, 0);
  assert.equal(h.tracker.calls.of('postMessage').length, 0);
  assert.deepEqual(await readdir(h.paths.storiesDir).catch(() => []), []);
});

test('AC-809.1 finish runs a follow-up tick after a tick that ran actions, so a resumed part gets its unit in the same pass', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING', { parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'GATES', subTaskKey: 'TASK-0001-01', branch: 'ai/task-0001-01' })] }));
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
  await h.orch.signal('resume', KEY);
  await h.orch.tick();
  assert.equal((await h.state.load(KEY))?.parts[0]?.state, 'GATES', 'the first tick only resumes the part');
  assert.equal(h.gates.calls.of().length, 0);
  const before = h.orch.tickCount;
  await h.orch.settled();
  assert.equal(h.orch.tickCount, before, 'settled makes no tick of its own');
  await h.orch.finish();
  assert.ok(h.orch.tickCount > before, 'finish ran a follow-up tick');
  assert.ok(h.gates.calls.of().length > 0, 'the follow-up tick started the gates of the part');
  await h.orch.stop();
});

test('TC-703 the kill switch aborts a running advisor call, and the call is a running unit while it lasts', async (t) => {
  const h = await makeEngine(t);
  const failed = { storyKey: KEY, unitId: `${KEY}:analyze-requirements:1`, step: 'analyze-requirements', state: 'ANALYZING', kind: 'agent' as const, message: 'The agent stalled', time: h.clock.now().toISOString() };
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  await saveOutcome(h.paths.storyDir(KEY), { id: failed.unitId, step: 'unit', ok: false, promptId: 'analyze-requirements', round: 1, failure: failed }, h.clock.now());
  let signal: AbortSignal | undefined;
  let release: () => void = () => undefined;
  h.options.advisor = {
    id: 'blocking',
    advise: (_incident, given) =>
      new Promise((_resolve, reject) => {
        signal = given;
        release = () => {
          reject(new Error('released'));
        };
        given.addEventListener('abort', release);
      }),
  };
  const orch = await h.restart();
  const running = orch.tick();
  try {
    for (let i = 0; i < 1000 && signal === undefined; i++) await delay(5);
    assert.ok(signal !== undefined);
    assert.deepEqual(orch.engine.running.list().map((unit) => unit.id), [`${KEY}:advisor`]);
    orch.setKillSwitch(true);
    assert.equal(signal.aborted, true);
  } finally {
    release();
  }
  await running;
  assert.equal(orch.engine.running.size, 0);
});

test('TC-732 a unit that ends while a slow tick is still reading other stories does not start a second time in that tick', async (t) => {
  const unitGate = Promise.withResolvers<undefined>();
  const readGate = Promise.withResolvers<undefined>();
  // Registered before the hook of `makeEngine`, so it runs first and a waiting unit cannot block the stop of the engine.
  t.after(() => {
    unitGate.resolve(undefined);
    readGate.resolve(undefined);
  });
  const h = await makeEngine(t);
  h.knowledge.queuePrepare({ status: 'ready', versions: {} }, { status: 'ready', versions: {} });
  let starts = 0;
  const entered = Promise.withResolvers<undefined>();
  const prepare = h.knowledge.prepare.bind(h.knowledge);
  h.knowledge.prepare = async (...args: Parameters<typeof prepare>) => {
    starts += 1;
    entered.resolve(undefined);
    await unitGate.promise;
    return prepare(...args);
  };
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.addStory(buildRecord('HUMAN_REVIEW', { key: 'TASK-0002' }));
  await h.orch.tick();
  await entered.promise;
  assert.equal(starts, 1, 'the first tick starts the unit');
  const load = h.state.load.bind(h.state);
  const reading = Promise.withResolvers<undefined>();
  h.state.load = async (key: string) => {
    if (key === 'TASK-0002') {
      reading.resolve(undefined);
      await readGate.promise;
    }
    return load(key);
  };
  const { running } = h.orch.engine;
  const ended = Promise.withResolvers<undefined>();
  const end = running.end.bind(running);
  running.end = (id) => {
    end(id);
    ended.resolve(undefined);
  };
  const slow = h.orch.tick();
  await reading.promise;
  unitGate.resolve(undefined);
  await ended.promise;
  readGate.resolve(undefined);
  await slow;
  await h.orch.settled();
  assert.equal(starts, 1, 'the unit that ended in the middle of the tick is not started again');
});

test('a failed unit does not reset the breaker of its system, and a unit that ends well does', async (t) => {
  const h = await makeEngine(t, { config: { teamLead: { advisor: 'none' } } });
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  const agent = h.orch.engine.core.modules.agent;
  const failuresOfAgent = (): number => h.orch.engine.breakers.states().find((state) => state.system === agent)?.failures ?? 0;
  h.orch.engine.breakers.restore([{ system: agent, failures: 2, status: 'closed' }]);
  h.units.failNext('analyze-requirements');
  await h.orch.tick();
  await h.orch.settled();
  assert.equal(failuresOfAgent(), 2);
  await h.addStory(buildRecord('ANALYZING', { key: 'TASK-0002', handled: { commentIds: ['railhand:TASK-0002:knowledge-ready'], fileHashes: {} } }));
  h.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  await h.orch.tick();
  await h.orch.settled();
  assert.equal(failuresOfAgent(), 0);
});

test('a knowledge step that a killed process left is known as a running unit, so its restarts are counted', async (t) => {
  const step = Promise.withResolvers<{ status: 'blocked'; reason: string }>();
  const entered = Promise.withResolvers<undefined>();
  // Registered before the hook of `makeEngine`, so it runs first and a step that still waits cannot block the stop of the engine.
  t.after(() => {
    step.resolve({ status: 'blocked', reason: 'end of the test' });
  });
  const h = await makeEngine(t);
  h.knowledge.prepare = () => {
    entered.resolve(undefined);
    return step.promise;
  };
  await h.addStory(buildRecord('ANALYZING'));
  await h.orch.tick();
  await entered.promise;
  assert.deepEqual(await scanRunningUnits(h.workDir), [`${KEY}:knowledge:1`]);
  step.resolve({ status: 'blocked', reason: 'the repository cannot be read' });
  await h.orch.settled();
  assert.deepEqual(await scanRunningUnits(h.workDir), []);
});

test('TC-335 a cancel ends in CANCELLED when the comment on the pull request fails, and the comment is tried once', async (t) => {
  const h = await makeEngine(t);
  const pr = await h.host.openDraftPullRequest(REPO, { title: 't', body: 'b', head: 'ai/task-0001-01', base: 'main' });
  const part = buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'PR_REVIEW', subTaskKey: 'TASK-0001-01', branch: 'ai/task-0001-01', pr: { number: pr.number, url: pr.url } });
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'IMPLEMENTING', parts: [part] }));
  await h.tracker.upsertSubTask(KEY, buildSubTaskInput(1));
  let posts = 0;
  h.host.createReview = () => {
    posts += 1;
    return Promise.reject(new OrchError('permanent', 'The conversation is locked', { system: 'github' }));
  };
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'cancel', args: [KEY], user: 'jdoe', time: h.clock.now().toISOString() });
  await h.orch.tick();
  await h.orch.settled();
  assert.equal((await h.state.load(KEY))?.state, 'CANCELLED');
  assert.equal(posts, 1);
});

test('a Team Lead block whose tracker message fails does not run again in a loop, and it ends when the tracker is back', async (t) => {
  const h = await makeEngine(t);
  const record = buildRecord('ANALYZING');
  record.handled.commentIds.push(`railhand:${KEY}:knowledge-ready`);
  await h.addStory(record);
  const failed = { storyKey: KEY, unitId: `${KEY}:analyze-requirements:1`, step: 'analyze-requirements', state: 'ANALYZING', kind: 'permanent' as const, message: 'no access', time: h.clock.now().toISOString() };
  await saveOutcome(h.paths.storyDir(KEY), { id: failed.unitId, step: 'unit', ok: false, promptId: 'analyze-requirements', round: 1, failure: failed }, h.clock.now());
  const post = h.tracker.postMessage.bind(h.tracker);
  let posts = 0;
  let down = true;
  h.tracker.postMessage = (key, message) => {
    posts += 1;
    return down ? Promise.reject(new OrchError('transient', 'HTTP 503', { system: 'atlassian' })) : post(key, message);
  };
  await h.orch.tick();
  await h.orch.settled();
  assert.equal(posts, 1);
  down = false;
  h.clock.advance(600_000);
  await h.orch.tick();
  await h.orch.settled();
  assert.equal((await h.state.load(KEY))?.state, 'BLOCKED');
});

test('TC-369 a failed status write of a cancelled story is not repeated in a loop, and it is done when the tracker is back', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'ANALYZING' }));
  const write = h.tracker.setStatus.bind(h.tracker);
  let writes = 0;
  let down = true;
  h.tracker.setStatus = (key, target) => {
    writes += 1;
    return down ? Promise.reject(new OrchError('permanent', 'No transition to this status', { system: 'atlassian' })) : write(key, target);
  };
  h.tracker.calls.calls.length = 0;
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'cancel', args: [KEY], user: 'jdoe', time: h.clock.now().toISOString() });
  await h.orch.tick();
  await h.orch.settled();
  assert.equal(writes, 1);
  assert.equal(h.tracker.calls.of('clearRequest').length, 0);
  down = false;
  h.clock.advance(600_000);
  await h.orch.tick();
  await h.orch.settled();
  assert.equal(writes, 2);
  assert.equal((await h.state.load(KEY))?.expected.status, 'CANCELLED');
  assert.equal(h.tracker.calls.of('clearRequest').length, 1);
});

test('a cancel request is still used after a tick that could not read the story', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'ANALYZING' }));
  const read = h.tracker.readIssue.bind(h.tracker);
  let fail = true;
  h.tracker.readIssue = (key) => (fail ? Promise.reject(new OrchError('transient', 'HTTP 503', { system: 'atlassian' })) : read(key));
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'cancel', args: [KEY], user: 'jdoe', time: h.clock.now().toISOString() });
  assert.deepEqual((await h.orch.tick()).unreadable, [KEY]);
  fail = false;
  await h.orch.tick();
  await h.orch.settled();
  assert.equal((await h.state.load(KEY))?.state, 'CANCELLED');
});

test('a cancel of another story is kept by a tick that is limited to one story', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { key: 'TASK-0001', stateBefore: 'ANALYZING' }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: 'TASK-0002', parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: 'TASK-0002-01' })] }));
  await h.tracker.upsertSubTask('TASK-0002', buildSubTaskInput(1));
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'resume', args: ['TASK-0002-01'], user: 'jdoe', time: h.clock.now().toISOString() });
  await h.orch.tick({ only: 'TASK-0001' });
  assert.equal((await h.state.load('TASK-0002'))?.parts[0]?.state, 'BLOCKED');
  await h.orch.tick();
  await h.orch.settled();
  assert.notEqual((await h.state.load('TASK-0002'))?.parts[0]?.state, 'BLOCKED');
});

test('a story whose record cannot be loaded does not stop the other stories or a command for them', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { key: 'TASK-0001', stateBefore: 'ANALYZING' }));
  await h.addStory(buildRecord('IMPLEMENTING', { key: 'TASK-0002', parts: [buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: 'TASK-0002-01' })] }));
  await h.tracker.upsertSubTask('TASK-0002', buildSubTaskInput(1));
  const load = h.state.load.bind(h.state);
  h.state.load = (key) => (key === 'TASK-0001' ? Promise.reject(new OrchError('permanent', 'The record has a newer schemaVersion', { system: 'markdown' })) : load(key));
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'resume', args: ['TASK-0002-01'], user: 'jdoe', time: h.clock.now().toISOString() });
  const report = await h.orch.tick();
  assert.deepEqual(report.stories, ['TASK-0002']);
  assert.deepEqual(report.unreadable, ['TASK-0001']);
  assert.equal((await readdir(h.paths.requestsDoneDir)).length, 1);
  await h.orch.settled();
  assert.notEqual((await h.state.load('TASK-0002'))?.parts[0]?.state, 'BLOCKED');
  assert.ok((await h.orch.leadStatus()).blocked.length >= 0);
});
