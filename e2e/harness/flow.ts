import { setTimeout as sleep } from 'node:timers/promises';
import type { StoryRecord } from '@railhand/core-api';
import type { E2eEnv } from './env.ts';
import { mergePullRequest, playBot, pullRequests } from './host.ts';
import type { BotAction } from './host.ts';
import { answerOpenRound, approveSpec, isApprovalRound, putStoryInInbox } from './person.ts';
import type { CliResult } from './run-cli.ts';
import { externalWrites, readRecord, storyKeys } from './story.ts';
import { describeStuck } from './stuck.ts';

/** The environment variable of the kill hook (core-engine `src/actions/test-hook.ts`). */
export const KILL_VARIABLE = 'RAILHAND_TEST_KILL_AFTER_WRITE';

/** One start of `railhand` in a drive. */
export interface RunInfo {
  /** The number of the call, from 1. A restart after a kill is a new call. */
  index: number;
  args: string[];
  result: CliResult;
  /** The number of external writes (different idempotency keys in the run log) that this call added. */
  writes: number;
  /** The kill hook was on in this call. */
  killAfter?: number;
}

/** What the person (and the bot) do between two runs. */
export interface Policy {
  /** The answers to the question rounds, in order. A profile approval is always answered with `approve`. */
  answers: string[];
  /** The bot opens one thread on the first bot review of a pull request, by the number of the pull request. */
  threads?: Record<number, NonNullable<BotAction['thread']>>;
  /** Merge a pull request when its part waits for the human review. Default true. */
  merge?: boolean;
  /** Approve the spec. Default true. */
  approveSpec?: boolean;
}

/** Options of `drive`. */
export interface DriveOptions {
  policy: Policy;
  /** The most calls of `run-once`. Default 40. */
  maxRuns?: number;
  /**
   * Turn the kill hook on in call number `run` with the count `after`. The call after the kill has no hook.
   * With `probe` a call that ends without a kill ends the drive at once (`killed: false`). Else it is an error.
   */
  kill?: { run: number; after: number; probe?: boolean };
  /** Stop when this is true after a call and the person step. Default: the story is `DONE`. */
  until?: (record: StoryRecord | undefined) => boolean;
  /** The command of each call. Default `['run-once']`. */
  command?: string[];
  /** The time limit of one call in milliseconds. Default: the limit of `startCli` (180 s). A real build needs more. */
  timeoutMs?: number;
}

/** The result of `drive`. */
export interface DriveResult {
  key: string | undefined;
  record: StoryRecord | undefined;
  runs: RunInfo[];
  /** True when the loop ended because nothing changed any more and `until` was false. */
  stuck: boolean;
  /** True when the kill hook stopped a call. Only a drive with `kill` can be killed. */
  killed: boolean;
}

/** The idempotency keys of all external writes in the run logs of all stories. */
async function writeKeys(env: E2eEnv): Promise<Set<string>> {
  const found = new Set<string>();
  for (const key of await storyKeys(env)) {
    for (const event of await externalWrites(env, key)) found.add(String(event.idempotencyKey));
  }
  return found;
}

async function mergeReady(env: E2eEnv, record: StoryRecord): Promise<boolean> {
  const waiting = record.parts.filter((part) => part.state === 'HUMAN_REVIEW' && part.pr !== undefined).sort((a, b) => a.number - b.number);
  for (const part of waiting) {
    const pr = pullRequests(env).find((stored) => stored.details.number === part.pr?.number);
    if (pr?.details.state !== 'open') continue;
    await mergePullRequest(env, pr.details.number);
    return true;
  }
  return false;
}

/** The person acts on what the last run left: answers a round, approves the spec, merges a pull request. Returns true when anything changed. */
export async function playPerson(env: E2eEnv, key: string, policy: Policy): Promise<boolean> {
  let changed = false;
  const answer = async (): Promise<boolean> =>
    (await answerOpenRound(env, key, (_heading, text) => (isApprovalRound(text) ? 'approve' : (policy.answers.shift() ?? 'Yes')))) !== undefined;
  while (await answer()) changed = true;
  if (policy.approveSpec !== false && (await approveSpec(env, key))) changed = true;
  const bot = playBot(env, (details, count) => {
    const thread = count === 1 ? policy.threads?.[details.number] : undefined;
    return thread === undefined ? {} : { thread };
  });
  if (bot.length > 0) changed = true;
  const record = await readRecord(env, key);
  if (policy.merge !== false && record !== undefined && (await mergeReady(env, record))) changed = true;
  return changed;
}

async function oneCall(env: E2eEnv, index: number, options: DriveOptions, killAfter?: number): Promise<RunInfo> {
  const before = (await writeKeys(env)).size;
  const args = options.command ?? ['run-once'];
  const extra = killAfter === undefined ? {} : { [KILL_VARIABLE]: String(killAfter) };
  const result = await env.run(args, { env: extra, ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) });
  return { index, args, result, writes: (await writeKeys(env)).size - before, ...(killAfter === undefined ? {} : { killAfter }) };
}

/** Part of the message of exit code 1 when another process holds the lock (core-engine `src/work/lock.ts`). */
const LOCK_HELD_TEXT = 'holds the work folder lock';

/** How often and how long the restart waits for the lock of the killed process (a Windows process can stay visible for a short time after its end). */
const LOCK_RETRIES = 10;
const LOCK_WAIT_MS = 1000;

/**
 * The call after a kill. It tries again when the lock of the killed process is still seen as held, like a person who starts again.
 * Any other failure ends the retries and the caller reports it.
 */
async function restartAfterKill(env: E2eEnv, options: DriveOptions, index: number): Promise<RunInfo> {
  let info = await oneCall(env, index, options);
  for (let retry = 0; retry < LOCK_RETRIES && info.result.code === 1 && info.result.stderr.includes(LOCK_HELD_TEXT); retry += 1) {
    await sleep(LOCK_WAIT_MS);
    info = await oneCall(env, index, options);
  }
  return info;
}

/**
 * What a drive keeps in memory between two calls. Together with the folder of the environment (and the answers that are still
 * in the policy) it is all that is needed to go on with the drive.
 */
export interface DriveState {
  runs: RunInfo[];
  key: string | undefined;
  killed: boolean;
  /** The number of the next loop, from 1. The kill hook uses this number. */
  call: number;
  /** What the story looked like after the last loop, to see a drive that does not move. */
  last: string;
}

/** The state of a drive before its first call. */
export function newDriveState(): DriveState {
  return { runs: [], key: undefined, killed: false, call: 1, last: '' };
}

/** The error of a call that did not end as expected, with all that is known about the story, the calls and the lock. */
async function callError(env: E2eEnv, loop: DriveState, text: string): Promise<Error> {
  const record = loop.key === undefined ? undefined : await readRecord(env, loop.key);
  return new Error(`${text}\n${await describeStuck(env, { key: loop.key, record, runs: loop.runs, stuck: false, killed: loop.killed })}`);
}

/**
 * One call of the drive, with the kill hook when the options ask for it in this call. A call that the hook stopped (exit code 137)
 * is called again at once without the hook, like a person who starts it again. Returns a result when the drive ends at this call.
 */
async function callOnce(env: E2eEnv, options: DriveOptions, call: number, loop: DriveState): Promise<DriveResult | undefined> {
  const kill = options.kill?.run === call ? options.kill : undefined;
  let info = await oneCall(env, loop.runs.length + 1, options, kill?.after);
  loop.runs.push(info);
  if (kill !== undefined) {
    if (info.result.code === 137) {
      loop.killed = true;
      info = await restartAfterKill(env, options, loop.runs.length + 1);
      loop.runs.push(info);
    } else if (kill.probe === true && info.result.code === 0) {
      return { key: loop.key, record: undefined, runs: loop.runs, stuck: false, killed: false };
    } else {
      throw await callError(env, loop, `The kill hook did not stop call ${String(call)} with the count ${String(kill.after)}.`);
    }
  }
  if (info.result.code !== 0) throw await callError(env, loop, `Call ${String(info.index)} of ${info.args.join(' ')} failed.`);
  return undefined;
}

/** One loop of a drive: a call of `railhand`, then the person and the bot. Returns a result when the drive ends here. */
async function step(env: E2eEnv, options: DriveOptions, state: DriveState): Promise<DriveResult | undefined> {
  const call = state.call;
  state.call += 1;
  const early = await callOnce(env, options, call, state);
  if (early !== undefined) return early;
  state.key ??= (await storyKeys(env))[0];
  const record = state.key === undefined ? undefined : await readRecord(env, state.key);
  const moved = state.key !== undefined && (await playPerson(env, state.key, options.policy));
  const result = (stuck: boolean): DriveResult => ({ key: state.key, record, runs: state.runs, stuck, killed: state.killed });
  if ((options.until ?? ((found) => found?.state === 'DONE'))(record)) return result(false);
  const fingerprint = JSON.stringify([record?.state, record?.parts.map((part) => part.state), record?.revision, moved]);
  if (fingerprint === state.last && !moved) return result(true);
  state.last = fingerprint;
  return undefined;
}

/** Goes on with a drive from `state` to its end, see `drive`. The story must be in the inbox already. */
export async function finishDrive(env: E2eEnv, options: DriveOptions, state: DriveState): Promise<DriveResult> {
  while (state.runs.length < (options.maxRuns ?? 40)) {
    const result = await step(env, options, state);
    if (result !== undefined) return result;
  }
  const record = state.key === undefined ? undefined : await readRecord(env, state.key);
  return { key: state.key, record, runs: state.runs, stuck: true, killed: state.killed };
}

/**
 * Starts a new story and plays it until the loop `call` is next. A test can keep a copy of the environment here and go on from
 * it many times with `finishDrive`. It throws when the drive ends before.
 */
export async function driveUpTo(env: E2eEnv, options: DriveOptions, call: number): Promise<DriveState> {
  const state = newDriveState();
  await putStoryInInbox(env);
  while (state.call < call) {
    if ((await step(env, options, state)) !== undefined) throw new Error(`The drive ended before call ${String(call)}.`);
  }
  return state;
}

/**
 * Plays a whole story: the person puts the story file into the inbox, then each loop calls `run-once` and plays the
 * person and the bot, until `until` is true or nothing changes any more (test-strategy section 3).
 */
export async function drive(env: E2eEnv, options: DriveOptions): Promise<DriveResult> {
  await putStoryInInbox(env);
  return finishDrive(env, options, newDriveState());
}
