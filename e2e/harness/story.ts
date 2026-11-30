import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PartRecord, StoryRecord } from '@railhand/core-api';
import type { E2eEnv } from './env.ts';

/** The folder of a story in the Markdown folder. */
export function storyDirOf(env: E2eEnv, key: string): string {
  return join(env.mdDir, 'stories', key);
}

/** The text of a file, or `undefined` when it does not exist. */
export async function readTextOrUndefined(file: string): Promise<string | undefined> {
  return readFile(file, 'utf8').catch(() => undefined);
}

/** The names in a folder, sorted. A missing folder gives an empty list. */
export async function names(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [])).sort();
}

/** The record of a story (`state.json`), or `undefined` before the story is accepted. */
export async function readRecord(env: E2eEnv, key: string): Promise<StoryRecord | undefined> {
  const text = await readTextOrUndefined(join(storyDirOf(env, key), 'state.json'));
  return text === undefined ? undefined : (JSON.parse(text) as StoryRecord);
}

/** The keys of all stories in the Markdown folder, sorted. */
export async function storyKeys(env: E2eEnv): Promise<string[]> {
  return (await names(join(env.mdDir, 'stories'))).filter((name) => /^[A-Z]+-\d+$/.test(name));
}

/** One event of a run log. */
export type LogEvent = Record<string, unknown>;

/** The events of `logs/run-log.jsonl` of a story in `workDir`. Broken lines are skipped. */
export async function readRunLog(env: E2eEnv, key: string): Promise<LogEvent[]> {
  const text = (await readTextOrUndefined(join(env.workDir, 'stories', key, 'logs', 'run-log.jsonl'))) ?? '';
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as LogEvent];
      } catch {
        return [];
      }
    });
}

/** The external writes of a story (events with an idempotency key), in log order. */
export async function externalWrites(env: E2eEnv, key: string): Promise<LogEvent[]> {
  return (await readRunLog(env, key)).filter((event) => event.kind === 'external-write' && typeof event.idempotencyKey === 'string');
}

/** The record of a part, or `undefined`. */
export function partOf(record: StoryRecord | undefined, number: number): PartRecord | undefined {
  return record?.parts.find((part) => part.number === number);
}

/** One gate result in an outcome file: the fields of `GateReport` that the end-to-end tests read. */
export interface GateOutcome {
  gate: number;
  status: string;
  command: string;
  reason: string;
}

/**
 * The gate results of one gate run of a part, from `outcomes/` in the work folder. `promptId` is `gates-fix`, `gates-pre-pr` or `gate-6`,
 * `round` counts from 1. It gives `undefined` when this run did not happen.
 */
export async function gateOutcome(env: E2eEnv, key: string, part: number, promptId: string, round: number): Promise<GateOutcome[] | undefined> {
  const dir = join(env.workDir, 'stories', key, 'outcomes');
  const suffix = `-${key}-${String(part).padStart(2, '0')}-${promptId}-${String(round)}.json`;
  const file = (await names(dir)).find((name) => name.endsWith(suffix));
  if (file === undefined) return undefined;
  const outcome = JSON.parse(await readFile(join(dir, file), 'utf8')) as { results?: GateOutcome[] };
  return outcome.results;
}
