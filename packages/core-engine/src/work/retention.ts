import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock, StoryRecord } from '@railhand/core-api';
import { atomicWrite, readOptional } from '../platform/files.ts';
import { workPaths } from './layout.ts';

const DAY_MS = 86_400_000;

/** What `runRetention` needs (AC-810.1). */
export interface RetentionDeps {
  workDir: string;
  /** `logs.retentionDays`. */
  retentionDays: number;
  clock: Clock;
  /** Reads the record of a story from the state store. A story without a record is never deleted. */
  loadRecord(key: string): Promise<StoryRecord | undefined>;
}

/** What was removed. */
export interface RetentionResult {
  /** The keys of the deleted story folders. */
  stories: string[];
  /** The number of deleted files in `requests/done/` and `requests/failed/`. */
  requests: number;
  /** The number of removed lines of `logs/process.jsonl` and `logs/railhand.log`. */
  processLogLines: number;
}

/** True for a story in a final state. */
export function isFinished(record: StoryRecord): boolean {
  return record.state === 'DONE' || record.state === 'CANCELLED';
}

/** The time that a story ended: the last history entry that goes to `DONE` or `CANCELLED`. */
export function endTime(record: StoryRecord): number | undefined {
  if (!isFinished(record)) return undefined;
  const entry = record.history.findLast((item) => item.to === record.state) ?? record.history.at(-1);
  const time = Date.parse(entry?.time ?? '');
  return Number.isNaN(time) ? undefined : time;
}

async function removeStories(deps: RetentionDeps, cutoff: number): Promise<string[]> {
  const paths = workPaths(deps.workDir);
  const removed: string[] = [];
  for (const key of (await readdir(paths.storiesDir).catch(() => [] as string[])).sort()) {
    try {
      const record = await deps.loadRecord(key);
      const ended = record === undefined ? undefined : endTime(record);
      if (ended === undefined || ended >= cutoff) continue;
      await rm(paths.storyDir(key), { recursive: true, force: true });
      await rm(paths.unpackedStory(key), { recursive: true, force: true });
      removed.push(key);
    } catch {
      // A story that cannot be read or has a strange name is kept. A later run tries again.
    }
  }
  return removed;
}

const NAME_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\.\d+)?Z/;

/** The time in a request file name (`requestFileName`), or the modification time when the name has none. */
async function requestTime(dir: string, name: string): Promise<number | undefined> {
  const match = NAME_TIME.exec(name);
  if (match !== null) {
    const [, year, month, day, hour, minute, second, fraction] = match;
    const parsed = Date.parse(`${year ?? ''}-${month ?? ''}-${day ?? ''}T${hour ?? ''}:${minute ?? ''}:${second ?? ''}${fraction ?? ''}Z`);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return stat(join(dir, name)).then((entry) => entry.mtimeMs, () => undefined);
}

async function removeRequests(deps: RetentionDeps, cutoff: number): Promise<number> {
  const paths = workPaths(deps.workDir);
  let count = 0;
  for (const dir of [paths.requestsDoneDir, paths.requestsFailedDir]) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const time = await requestTime(dir, name);
      if (time === undefined || time >= cutoff) continue;
      await rm(join(dir, name), { force: true });
      count += 1;
    }
  }
  return count;
}

function lineTime(line: string): number | undefined {
  try {
    const value = JSON.parse(line) as { time?: unknown } | null;
    const time = typeof value?.time === 'string' ? Date.parse(value.time) : Number.NaN;
    return Number.isNaN(time) ? undefined : time;
  } catch {
    return undefined;
  }
}

/** Removes the old lines of a log file. A line that has no time is kept. The file is only written when a line goes. */
async function trimLogFile(file: string, cutoff: number): Promise<number> {
  const text = await readOptional(file);
  if (text === undefined) return 0;
  const lines = text.split('\n').filter((line) => line !== '');
  const kept = lines.filter((line) => (lineTime(line) ?? cutoff) >= cutoff);
  if (kept.length === lines.length) return 0;
  await atomicWrite(file, kept.length === 0 ? '' : kept.join('\n') + '\n');
  return lines.length - kept.length;
}

async function trimLogs(deps: RetentionDeps, cutoff: number): Promise<number> {
  const paths = workPaths(deps.workDir);
  return (await trimLogFile(paths.processLog, cutoff)) + (await trimLogFile(paths.logFile, cutoff));
}

/**
 * Deletes the story folders, request files and log lines that are older than `logs.retentionDays` (AC-810.1, NFR-06).
 * A story folder goes only when the story is `DONE` or `CANCELLED` and ended before the limit, together with its unpacked files
 * (`cleanup unpack`). The caller runs it once a day.
 * It runs between ticks. A line that a unit appends during the rewrite of the process log can be lost, which is a small risk for old data.
 */
export async function runRetention(deps: RetentionDeps): Promise<RetentionResult> {
  const cutoff = deps.clock.now().getTime() - deps.retentionDays * DAY_MS;
  return { stories: await removeStories(deps, cutoff), requests: await removeRequests(deps, cutoff), processLogLines: await trimLogs(deps, cutoff) };
}
