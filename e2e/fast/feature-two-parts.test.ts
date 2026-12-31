import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { assertAllStepsUsed } from '../harness/agent-steps.ts';
import { E2eEnv } from '../harness/env.ts';
import { drive, driveUpTo, finishDrive } from '../harness/flow.ts';
import type { DriveResult } from '../harness/flow.ts';
import { keepCopy } from '../harness/keep-copy.ts';
import { pickKeys, readExpected, snapshotOf } from '../harness/snapshot.ts';
import type { Snapshot } from '../harness/snapshot.ts';
import { readRunLog, storyDirOf } from '../harness/story.ts';
import { assertNotStuck, describeStuck, shorten, snapshotDifferences } from '../harness/stuck.ts';
import { FEATURE_POLICY, ROUNDING_ANSWER } from './policies.ts';

const SCENARIO = 'feature-two-parts';

interface Finished {
  env: E2eEnv;
  result: DriveResult;
  /** Missing for a drive that a probe ended before the end of the story. */
  snapshot: Snapshot | undefined;
  killed: boolean;
}

/** Checks and reads what a drive left. */
async function outcomeOf(env: E2eEnv, result: DriveResult): Promise<Finished> {
  const ended = result.record !== undefined;
  // Each scripted step must be used, also after a kill and a restart (a rerun may use the extra steps that the scenario marks as optional).
  if (ended && !result.stuck) {
    await assertAllStepsUsed(env, { killed: result.killed }).catch(async (error: unknown) => {
      throw new Error(`${String(error)}\n${await describeStuck(env, result)}`, { cause: error });
    });
  }
  return { env, result, snapshot: ended ? await snapshotOf(env, result.key) : undefined, killed: result.killed };
}

async function runFeature(t: TestContext): Promise<Finished> {
  const env = await E2eEnv.create(t, { scenario: SCENARIO });
  return outcomeOf(env, await drive(env, { policy: FEATURE_POLICY() }));
}

/** The baseline of TC-2201, shared with TC-2203 (the test cases run one after the other in this file). */
let baseline: Finished | undefined;

test('TC-2201 a feature story with two parts goes from the inbox to DONE', { timeout: 300_000 }, async (t) => {
  const finished = await runFeature(t);
  baseline = finished;
  const { env, result } = finished;
  const snapshot = finished.snapshot;
  assert.ok(snapshot !== undefined, 'the story ended');
  await assertNotStuck(env, result, 'the story must end by itself');
  const expected = (await readExpected(env)) as { snapshot: Record<string, unknown>; decision: string };
  assert.deepEqual(pickKeys(snapshot, expected.snapshot), expected.snapshot);
  // One question round with the exact words of the person (AC-304.2), one sub-task file per part, two pull requests.
  assert.match(await readFile(join(env.workDir, 'stories', result.key ?? '', 'decisions.md'), 'utf8'), new RegExp(`## DEC-001[\\s\\S]*Answer: ${expected.decision}`));
  assert.equal(snapshot.subtaskFiles.length, 2);
  assert.equal(snapshot.pullRequests.length, 2);
  assert.equal(result.runs.at(-1)?.result.code, 0, 'the last call exits with 0');
  // The story folder of the person has no open item left.
  assert.match(await readFile(join(storyDirOf(env, result.key ?? ''), 'status.md'), 'utf8'), /DONE/);
  assert.equal(ROUNDING_ANSWER, expected.decision);
  // Part 2 is blocked by part 1: it starts to code only after part 1 is done (the person merged pull request 1).
  const log = await readRunLog(env, result.key ?? '');
  const at = (part: number, to: string): number => log.findIndex((event) => event.kind === 'part-state' && event.part === part && event.to === to);
  assert.ok(at(1, 'DONE') >= 0, 'part 1 reached DONE');
  assert.ok(at(2, 'CODING') > at(1, 'DONE'), 'part 2 starts to code after part 1 is DONE');
});

/** The number of environments that TC-2203 runs at the same time. */
const LANES = 4;

/** Runs the jobs with at most `limit` at the same time. */
async function pool<T>(jobs: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < jobs.length) {
      const index = next;
      next += 1;
      results[index] = await (jobs[index] as () => Promise<T>)();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, lane));
  return results;
}

/** How a kill point ended other than the baseline, or `undefined` when it ended like it. */
async function differenceOf(run: Finished, base: Finished): Promise<string | undefined> {
  if (run.result.stuck) return `the story did not end\n${await describeStuck(run.env, run.result)}`;
  try {
    assert.deepEqual(run.snapshot, base.snapshot);
    return undefined;
  } catch (error) {
    const keys = snapshotDifferences(base.snapshot ?? {}, run.snapshot ?? {});
    return `the result differs from TC-2201:\n${keys === '' ? (error as Error).message : keys}\n${await describeStuck(run.env, run.result)}`;
  }
}

/** The most characters of one failed kill point in the message of the test. */
const FAILURE_CHARS = 6000;

/**
 * Kills call `call` after its write 1, 2, 3 and so on, until the call ends without a kill. The calls before it are the same
 * for each kill point, so they run only once: each kill point starts from a copy of the environment before call `call`.
 * Returns the number of kill points and adds a line to `failures` for each one that did not end like the baseline.
 */
async function killPointsOf(t: TestContext, base: Finished, call: number, failures: string[]): Promise<number> {
  const env = await E2eEnv.create(t, { scenario: SCENARIO });
  const policy = FEATURE_POLICY();
  const before = await driveUpTo(env, { policy }, call);
  const restore = await keepCopy(t, env.root);
  let kills = 0;
  for (let n = 1; ; n += 1) {
    const where = `call ${String(call)}, kill after write ${String(n)}`;
    if (n > 1) await restore();
    try {
      // Each kill point gets its own copy of what the drive and the person keep in memory.
      const options = { policy: { ...policy, answers: [...policy.answers] }, kill: { run: call, after: n, probe: true } };
      const run = await outcomeOf(env, await finishDrive(env, options, structuredClone(before)));
      if (!run.killed) break;
      kills += 1;
      const difference = await differenceOf(run, base);
      if (difference !== undefined) failures.push(`${where}: ${shorten(difference, FAILURE_CHARS)}`);
    } catch (error) {
      failures.push(`${where}: ${shorten(error instanceof Error ? error.message : String(error), FAILURE_CHARS)}`);
      break;
    }
  }
  await env.dispose();
  return kills;
}

// A process starts slowly on Windows, so the same work takes about four times as long there.
const TC_2203_TIMEOUT_MS = process.platform === 'win32' ? 3_600_000 : 1_800_000;

test('TC-2203 a kill after each external write and a restart give the same result as TC-2201', { timeout: TC_2203_TIMEOUT_MS }, async (t) => {
  const base = baseline ?? (await runFeature(t));
  const calls = base.result.runs.map((run) => ({ call: run.index, writes: run.writes }));
  assert.ok(calls.reduce((sum, entry) => sum + entry.writes, 0) >= 20, 'the story makes many external writes');
  // For each call of TC-2201 the kill count n goes up from 1 until a call ends without a kill: that is each external write of the call.
  const failures: string[] = [];
  const jobs = calls.map(({ call, writes }) => async (): Promise<{ call: number; kills: number; writes: number }> => {
    const kills = await killPointsOf(t, base, call, failures).catch((error: unknown) => {
      failures.push(`call ${String(call)}, before the first kill: ${shorten(String(error), FAILURE_CHARS)}`);
      return 0;
    });
    return { call, kills, writes };
  });
  const results = await pool(jobs, LANES);
  assert.deepEqual(failures, [], failures.join('\n\n'));
  // Each call that wrote something has at least one kill point. The hook counts actions with an `idempotencyKey`. One such action can
  // make several writes in the run log (for example a sub-task for each part), so a call has fewer kill points than writes.
  for (const { call, kills, writes } of results) assert.ok(writes === 0 || kills >= 1, `call ${String(call)} has ${String(writes)} external writes but no kill point`);
  const total = results.reduce((sum, entry) => sum + entry.kills, 0);
  assert.ok(total >= 20, `the story has only ${String(total)} kill points`);
  const perCall = results.map((entry) => `${String(entry.call)}:${String(entry.kills)}`).join(' ');
  console.log(`TC-2203: ${String(total)} kill points in ${String(results.length)} calls (call:kill points ${perCall})`);
});
