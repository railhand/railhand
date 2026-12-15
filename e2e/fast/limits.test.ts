import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertAllStepsUsed } from '../harness/agent-steps.ts';
import { E2eEnv } from '../harness/env.ts';
import { drive } from '../harness/flow.ts';
import { describeRun } from '../harness/run-cli.ts';
import { readExpected } from '../harness/snapshot.ts';
import type { LogEvent } from '../harness/story.ts';
import { partOf, readRecord, readRunLog } from '../harness/story.ts';
import { assertNotStuck } from '../harness/stuck.ts';

/** The number of gate rounds of part 1 in the run log: the first run and the runs after each fix. */
async function gateRounds(env: E2eEnv, key: string): Promise<number> {
  return (await readRunLog(env, key)).filter((event) => event.kind === 'gates' && event.part === 1 && event.stage === 'fix').length;
}

/** The report text of the newest block of the story: from the failure record of the Team Lead or the message of the story. */
function blockReport(events: LogEvent[]): string {
  return events
    .filter((event) => typeof event.report === 'string')
    .map((event) => String(event.report))
    .at(-1) ?? '';
}

test('TC-2205 Gate 3 fails in each round: the part is BLOCKED after 3 rounds, resume runs 3 more rounds, cancel gives CANCELLED', { timeout: 300_000 }, async (t) => {
  // No advisor, so the report of the block comes from the template with its five parts (AC-705.1).
  const env = await E2eEnv.create(t, { scenario: 'limits', config: { teamLead: { advisor: 'none' } } });
  const expected = (await readExpected(env)) as { gateRoundsBeforeBlock: number; gateRoundsAfterResume: number; reportParts: string[]; finalState: string };
  const first = await drive(env, { policy: { answers: [], merge: false }, until: (record) => partOf(record, 1)?.state === 'BLOCKED' });
  await assertNotStuck(env, first, 'the part must be blocked');
  const key = first.key ?? '';
  const part = partOf(first.record, 1);
  assert.equal(await gateRounds(env, key), expected.gateRoundsBeforeBlock, 'three gate rounds, then the block');
  assert.equal(part?.state, 'BLOCKED');
  const report = blockReport(await readRunLog(env, key));
  for (const heading of expected.reportParts) assert.match(report, new RegExp(`## ${heading}`), `the report has the part "${heading}"`);
  // `resume` resets the counter of the loop that blocked, so three more rounds run (AC-318.2).
  const resumed = await env.run(['resume', key]);
  assert.equal(resumed.code, 0, describeRun(resumed));
  assert.equal(await gateRounds(env, key), expected.gateRoundsAfterResume, 'three more gate rounds');
  assert.equal(partOf(await readRecord(env, key), 1)?.state, 'BLOCKED', 'the part is blocked again');
  // `cancel` stops the story. A part that never had a pull request has no comment to post.
  const cancelled = await env.run(['cancel', key]);
  assert.equal(cancelled.code, 0, describeRun(cancelled));
  const record = await readRecord(env, key);
  assert.ok(record !== undefined, 'the story still has its record');
  assert.equal(record.state, expected.finalState);
  assert.ok(record.parts.every((entry) => entry.state === 'CANCELLED'), 'each part is cancelled');
  await assertAllStepsUsed(env);
});
