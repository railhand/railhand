import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertAllStepsUsed } from '../harness/agent-steps.ts';
import { E2eEnv } from '../harness/env.ts';
import { driveServe } from '../harness/flow-serve.ts';
import { armFaults } from '../harness/host.ts';
import { pickKeys, readExpected, snapshotOf } from '../harness/snapshot.ts';
import type { LogEvent } from '../harness/story.ts';
import { readRunLog } from '../harness/story.ts';

/** The last event of each failure record, by record ID (AC-706.2: the status of a record is its last event). */
function recordsOf(events: LogEvent[]): Map<string, LogEvent> {
  const records = new Map<string, LogEvent>();
  for (const event of events.filter((entry) => entry.kind === 'failure-record')) records.set(String(event.recordId), { ...records.get(String(event.recordId)), ...event });
  return records;
}

/** The agent runs that the story needs: the stall, the repair of the invalid result, the advisor answers and the replan (AC-704.3, AC-902). */
async function assertUnitsRan(env: E2eEnv, key: string, expected: { agentRuns: Record<string, number>; leadDecisions: Record<string, number> }): Promise<void> {
  const events = await readRunLog(env, key);
  const runs = events.filter((event) => event.kind === 'agent-run');
  const counts: Record<string, number> = {};
  for (const run of runs) counts[String(run.promptId)] = (counts[String(run.promptId)] ?? 0) + 1;
  assert.deepEqual(counts, expected.agentRuns, 'the agent ran each unit as often as the scenario says');
  // The repair run: the first plan was not valid, so `repair-result` ran once and its result was valid.
  const ends = events.filter((event) => event.kind === 'agent-run-end');
  const endOf = (unit: string): LogEvent | undefined => ends.find((event) => event.unit === unit);
  assert.equal(endOf('TASK-0001-01:write-plan:1')?.status, 'stalled', 'the first plan run stalled');
  assert.equal(endOf('TASK-0001-01:write-plan:2')?.resultValid, false, 'the second plan run gave an invalid result');
  assert.equal(endOf('TASK-0001-01:repair-result:2')?.resultValid, true, 'the repair run fixed the result');
  // The advisor answers: retry after the stall and replan after the plan problem. The replan writes a third plan (counter `replans` is checked above).
  // The starts of the units are decisions too (AC-701.3). Only the decisions about failures are counted here.
  const decisions: Record<string, number> = {};
  for (const event of events.filter((entry) => entry.kind === 'lead-decision' && entry.action !== 'start')) {
    const name = `${String(event.rule)}:${String(event.action)}`;
    decisions[name] = (decisions[name] ?? 0) + 1;
  }
  assert.deepEqual(decisions, expected.leadDecisions, 'the Team Lead decided retry, replan and the waits of the transient errors');
}

test('TC-2204 failures: a stall, a repaired result, a replan and 5 transient errors end in the human review', { timeout: 420_000 }, async (t) => {
  // The cooldown of the breaker is 1 minute, the least that the config allows. The test uses `serve`, because the breaker lives in memory.
  const env = await E2eEnv.create(t, { scenario: 'failures', config: { markdown: { pollSeconds: 1 }, teamLead: { breaker: { failures: 5, cooldownMinutes: 1 } } } });
  const expected = (await readExpected(env)) as {
    snapshot: Record<string, unknown>;
    failureRecords: Record<string, number>;
    replans: number;
    breaker: string[];
    agentRuns: Record<string, number>;
    leadDecisions: Record<string, number>;
  };
  await armFaults(env, 5);
  const result = await driveServe(env, { policy: { answers: [], merge: false }, until: (record) => record?.state === 'HUMAN_REVIEW', timeoutMs: 360_000 });
  assert.equal(result.reached, true, `the story must reach the human review, it is ${result.record?.state ?? 'unknown'}\n${result.exit.stdout.slice(-3000)}`);
  if (process.platform !== 'win32') assert.equal(result.exit.code, 0, 'serve stops with exit code 0 after SIGTERM');
  const key = result.key ?? '';
  assert.deepEqual(pickKeys(await snapshotOf(env, key), expected.snapshot), expected.snapshot);
  assert.equal(result.record?.parts[0]?.counters.replans, expected.replans, 'the part is planned again once');
  // One failure record for each event (AC-706.1, AC-706.2).
  const records = [...recordsOf(await readRunLog(env, key)).values()];
  const count = (test: (record: LogEvent) => boolean): number => records.filter(test).length;
  assert.equal(count((record) => record.what === 'stall'), expected.failureRecords.stall, 'one record for the stall');
  assert.equal(count((record) => record.errorKind === 'transient'), expected.failureRecords.transient, 'one record for each transient error');
  assert.equal(count((record) => record.step === 'implement-part' && record.errorKind === 'agent'), expected.failureRecords.planProblem, 'one record for the plan problem');
  assert.equal(records.length, Object.values(expected.failureRecords).reduce((sum, n) => sum + n, 0), 'no record besides the three kinds of events');
  assert.ok(records.every((record) => record.status === 'resolved'), 'each failure ended well, none ended in a block');
  await assertUnitsRan(env, key, expected);
  // The breaker of the code host opened and closed: one notification for each (AC-703.6).
  const lines = result.exit.stdout.split('\n').filter((line) => line.startsWith('{') && line.includes('"kind":"breaker"'));
  for (const title of expected.breaker) assert.equal(lines.filter((line) => line.includes(title)).length, 1, `one notification "${title}"`);
  await assertAllStepsUsed(env);
});
