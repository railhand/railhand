import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { installCrashHandlers, recordProcessCrash, recordUncaught, runningUnitsOf, scanRunningUnits } from '../../src/lead/crash.ts';
import { openFailureRecord, readFailureRecords, shortMessage } from '../../src/lead/records.ts';
import { LeadFailureSink } from '../../src/lead/sink.ts';
import { findingFingerprint, leadStoryOf, loopsOf } from '../../src/lead/snapshot.ts';
import { leadToActions } from '../../src/lead/to-actions.ts';
import { Masker } from '../../src/log/mask.ts';
import { RunLog, readRunLog } from '../../src/log/run-log.ts';
import { acquireLock } from '../../src/work/lock.ts';
import { ensureWorkDir, workPaths } from '../../src/work/layout.ts';
import { buildRecord, gate1, gatesDone, stepFailed } from '../builders.ts';
import { failureOf, unitOf } from './helpers.ts';

test('TC-725 a stale lock gives a process crash record with the heartbeat and the running units', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const masker = new Masker();
  const storyLog = new RunLog(paths.runLog('TASK-0001'), { clock, masker });
  await storyLog.append({ kind: 'agent-run', storyKey: 'TASK-0001', unit: 'TASK-0001:write-spec:1' });
  await storyLog.append({ kind: 'agent-run', storyKey: 'TASK-0001', unit: 'TASK-0001:old:1' });
  await storyLog.append({ kind: 'agent-run-end', storyKey: 'TASK-0001', unit: 'TASK-0001:old:1' });
  const dead = await acquireLock(workDir, 4_000_001, clock, () => true);
  assert.ok('heartbeat' in dead);
  clock.advance(60_000);
  await dead.heartbeat();
  const lock = await acquireLock(workDir, 4_000_002, clock, () => false);
  assert.ok('staleFrom' in lock);
  assert.equal(lock.staleFrom.pid, 4_000_001);
  const units = await scanRunningUnits(workDir);
  assert.deepEqual(units, ['TASK-0001:write-spec:1']);
  const log = new RunLog(paths.processLog, { clock, masker });
  const crash = await recordProcessCrash(log, lock.staleFrom ?? lock.info, units);
  const [event] = await readRunLog(paths.processLog);
  assert.equal(event?.what, 'process crash');
  assert.equal(event.heartbeat, '2026-10-28T10:01:00.000Z');
  assert.deepEqual(event.units, ['TASK-0001:write-spec:1']);
  assert.equal(crash.heartbeat, '2026-10-28T10:01:00.000Z');
  assert.equal(readFailureRecords(await readRunLog(paths.processLog))[0]?.what, 'process crash');
});

test('TC-804 the lock of a dead process is replaced and the crash is recorded', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  await acquireLock(workDir, 4_000_001, clock, () => true);
  const lock = await acquireLock(workDir, 4_000_002, clock, () => false);
  assert.ok('staleFrom' in lock);
  assert.equal(lock.info.pid, 4_000_002);
  const log = new RunLog(paths.processLog, { clock, masker: new Masker() });
  await recordProcessCrash(log, lock.staleFrom ?? lock.info, []);
  assert.equal((await readRunLog(paths.processLog)).length, 1);
});

test('an uncaught error is written with its stack before the process exits', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const log = new RunLog(paths.processLog, { clock: fixedClock('2026-10-28T10:00:00.000Z'), masker: new Masker() });
  const handlers = new Map<string, (error: unknown) => void>();
  const exits: number[] = [];
  installCrashHandlers(log, { on: (event, handler) => handlers.set(event, handler), exit: (code) => exits.push(code) });
  handlers.get('uncaughtException')?.(new Error('boom'));
  let events = await readRunLog(paths.processLog);
  for (let i = 0; i < 1000 && (events.length === 0 || exits.length === 0); i++) {
    await delay(5);
    events = await readRunLog(paths.processLog);
  }
  const [event] = events;
  assert.equal(event?.origin, 'uncaughtException');
  assert.match(String(event.logExcerpt), /boom/);
  assert.deepEqual(exits, [1]);
  await recordUncaught(log, 'plain text', 'unhandledRejection');
  assert.equal((await readRunLog(paths.processLog)).length, 2);
});

test('runningUnitsOf uses the newest event of each unit', () => {
  const events = [{ kind: 'agent-run', unit: 'a' }, { kind: 'agent-run', unit: 'b' }, { kind: 'agent-run-end', unit: 'a' }, { kind: 'agent-run', unit: 'a' }];
  assert.deepEqual(runningUnitsOf(events), ['b', 'a']);
});

test('the message of a record is cut to 500 characters', () => {
  assert.equal(shortMessage('x'.repeat(900)).length, 500);
  assert.equal(shortMessage('short'), 'short');
});

test('the failure sink keeps one failure per unit, wakes the tick and never throws', () => {
  let wakes = 0;
  const sink = new LeadFailureSink(() => {
    wakes += 1;
    throw new Error('hook broke');
  });
  sink.report(failureOf());
  sink.report(failureOf());
  assert.equal(sink.pending().length, 1);
  assert.equal(wakes, 2);
  assert.equal(sink.drain().length, 1);
  assert.equal(sink.drain().length, 0);
});

test('leadToActions turns a start into the actions of its unit and wraps the rest', () => {
  const actions = leadToActions([{ type: 'start', unit: unitOf() }, { type: 'breaker', state: { system: 'tracker', failures: 0, status: 'closed' } }, { type: 'release', storyKey: 'TASK-0001', failure: failureOf() }]);
  assert.deepEqual(actions.map((a) => a.kind), ['log', 'lead', 'lead']);
  assert.equal(actions[1]?.kind === 'lead' ? actions[1].storyKey : '', '(process)');
});

test('leadStoryOf reads failures, fix loops and counters from the record and the outcomes', () => {
  const failed = stepFailed('fix-spec', 2);
  const outcomes = [gatesDone([gate1('FAILED', [{ id: 'f1', severity: 'HIGH', ruleId: 'R1', quote: 'a  b', text: 't', fix: 'f' }])], 1), gatesDone([gate1('FAILED')], 2), failed];
  const record = buildRecord('SPEC_DRAFTING', { costUsd: 4.5 });
  const story = leadStoryOf(record, { outcomes, pending: [failed], extraFailures: [failureOf({ unitId: 'other' }), failed.failure], events: [] });
  assert.deepEqual(story.failures.map((f) => f.unitId), [failed.failure.unitId, 'other']);
  assert.equal(story.costUsd, 4.5);
  assert.deepEqual(story.loops[0]?.counts, [2, 1]);
  assert.equal(findingFingerprint({ ruleId: 'R1', quote: 'a b' }), findingFingerprint({ ruleId: 'R1', quote: 'a  b' }));
  assert.equal(findingFingerprint({ ruleId: 'R1', quote: 'a' }).length, 16);
  assert.equal(loopsOf(outcomes, '2099-01-01T00:00:00.000Z').length, 0);
});

test('the resume of a part starts a new fix loop of that part and the story history is not needed (AC-318.2, AC-703.3)', () => {
  const round = (n: number, time: string): ReturnType<typeof gatesDone> => ({ ...gatesDone([gate1('FAILED')], n), partNumber: 1, finishedAt: time });
  const outcomes = [round(1, '2026-10-28T10:00:00.000Z'), round(2, '2026-10-28T10:10:00.000Z'), round(3, '2026-10-28T10:40:00.000Z')];
  assert.deepEqual(loopsOf(outcomes)[0]?.counts, [1, 1, 1]);
  const resumed = [{ kind: 'part-state', storyKey: 'TASK-0001', part: 1, to: 'FIXING', reason: 'resume', time: '2026-10-28T10:30:00.000Z' }];
  const story = leadStoryOf(buildRecord('IMPLEMENTING'), { outcomes, pending: [], events: resumed });
  assert.deepEqual(story.loops[0]?.counts, [1], 'only the rounds after the resume count');
  assert.deepEqual(loopsOf(outcomes, undefined, new Map([[2, '2099-01-01T00:00:00.000Z']]))[0]?.counts, [1, 1, 1], 'the resume of another part changes nothing');
});

test('a failure record that is open is found from the events', () => {
  const events = [
    { kind: 'failure-record', recordId: 'F-1', status: 'waiting', unit: 'TASK-0001:fix-spec:1', time: '2026-10-28T10:00:00.000Z', step: 'fix-spec' },
  ];
  const story = leadStoryOf(buildRecord('SPEC_DRAFTING'), { outcomes: [], pending: [], events });
  assert.deepEqual(story.openRecords, [{ id: 'F-1', family: 'TASK-0001:fix-spec', time: '2026-10-28T10:00:00.000Z', status: 'waiting' }]);
  assert.equal(workPaths('/w').processLog, join('/w', 'logs', 'process.jsonl'));
});

test('TC-724 a secret that the 500 character cut of a failure message divides is masked first', async (t) => {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  const token = 'tok-3f9a1c7e5b2d8a4f';
  const masker = new Masker();
  masker.register(token);
  const log = new RunLog(paths.processLog, { clock: fixedClock('2026-10-28T10:00:00.000Z'), masker });
  const message = `${'x '.repeat(245)}${token}`;
  await openFailureRecord(log, failureOf({ message }), { status: 'retrying', attempt: 1 });
  await recordUncaught(log, new Error(message), 'uncaughtException');
  const messages = (await readRunLog(paths.processLog)).map((event) => event.message);
  assert.deepEqual(messages, [`${'x '.repeat(245)}***`, `${'x '.repeat(245)}***`]);
});

test('a unit-start without unit-end is a running unit', () => {
  const events = [{ kind: 'unit-start', unit: 'TASK-0001:knowledge:1' }, { kind: 'unit-start', unit: 'TASK-0001-01:gates-fix:1' }, { kind: 'unit-end', unit: 'TASK-0001:knowledge:1' }];
  assert.deepEqual(runningUnitsOf(events), ['TASK-0001-01:gates-fix:1']);
});
