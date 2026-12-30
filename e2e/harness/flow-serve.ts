import type { StoryRecord } from '@railhand/core-api';
import type { E2eEnv } from './env.ts';
import { playPerson } from './flow.ts';
import type { Policy } from './flow.ts';
import { putStoryInInbox } from './person.ts';
import type { CliResult } from './run-cli.ts';
import { readRecord, storyKeys } from './story.ts';

/** Options of `driveServe`. */
export interface ServeDriveOptions {
  policy: Policy;
  until: (record: StoryRecord | undefined) => boolean;
  /** The longest time of the whole run. Default 240 s. */
  timeoutMs?: number;
  /** The pause between two looks of the person. Default 400 ms. */
  intervalMs?: number;
}

/** The result of `driveServe`. */
export interface ServeDriveResult {
  key: string | undefined;
  record: StoryRecord | undefined;
  /** What the process of `serve` gave back after SIGTERM. */
  exit: CliResult;
  reached: boolean;
}

/** A half written file (`SyntaxError`) or a file that is not there yet (`ENOENT`). Any other error is a real problem. */
function isHalfWritten(error: unknown): boolean {
  return error instanceof SyntaxError || (error as { code?: unknown } | null)?.code === 'ENOENT';
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The time that `serve` gets after the end of the drive, to stop after SIGTERM, before the harness kills it. */
const STOP_MS = 30_000;

/**
 * Plays a whole story with `railhand serve`: the person puts the story file into the inbox and then looks every few hundred
 * milliseconds, answers rounds, approves the spec and plays the bot, while the process polls and ticks. When `until` is true (or
 * the time is over) it sends SIGTERM, and `serve` must stop with exit code 0 (AC-807.3).
 */
export async function driveServe(env: E2eEnv, options: ServeDriveOptions): Promise<ServeDriveResult> {
  await putStoryInInbox(env);
  const driveMs = options.timeoutMs ?? 240_000;
  // Without its own limit the process would be killed after the default limit of `startCli`, before the drive ends.
  const server = env.start(['serve'], { timeoutMs: driveMs + STOP_MS });
  const state = { ended: false };
  void server.result.then(() => {
    state.ended = true;
  });
  const deadline = Date.now() + driveMs;
  let key: string | undefined;
  let record: StoryRecord | undefined;
  let reached = false;
  while (!state.ended && Date.now() < deadline && !reached) {
    await pause(options.intervalMs ?? 400);
    try {
      key ??= (await storyKeys(env))[0];
      if (key === undefined) continue;
      await playPerson(env, key, options.policy);
      record = await readRecord(env, key);
      reached = options.until(record);
    } catch (error) {
      // The process may write a file at the same moment. The next look sees it whole.
      if (isHalfWritten(error)) continue;
      server.child.kill('SIGTERM');
      throw error;
    }
  }
  if (!state.ended) server.child.kill('SIGTERM');
  return { key, record, exit: await server.result, reached };
}
