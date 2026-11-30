import { readdir } from 'node:fs/promises';
import type { FailureDetails, FailureRecord } from '@railhand/core-api';
import { openRecordsOf, readFailureRecords } from '../lead/records.ts';
import { maskValue } from '../log/mask.ts';
import type { Masker } from '../log/mask.ts';
import { readRunLog } from '../log/run-log.ts';
import type { WorkPaths } from '../work/layout.ts';

/** The most records that `listFailures` returns (FR-706, core-api section 3.7). */
export const MAX_FAILURES = 200;

const HOUR_MS = 3_600_000;

/** A failure record and the log file that holds it. */
export interface LoggedFailure {
  details: FailureDetails;
  file: string;
}

/** The run log files that can hold failure records: the process log and the run log of each story folder. */
async function logFiles(paths: WorkPaths): Promise<string[]> {
  const names = await readdir(paths.storiesDir).catch(() => [] as string[]);
  const files = [paths.processLog];
  for (const name of names.sort()) {
    try {
      files.push(paths.runLog(name));
    } catch {
      // A folder name that is not a story key is not a story.
    }
  }
  return files;
}

/** Reads the failure records of all logs. A log that cannot be read is skipped. */
export async function readAllFailures(paths: WorkPaths): Promise<LoggedFailure[]> {
  const found: LoggedFailure[] = [];
  for (const file of await logFiles(paths)) {
    const events = await readRunLog(file).catch(() => []);
    for (const details of readFailureRecords(events)) found.push({ details, file });
  }
  return found;
}

/** The short form of a record: no log excerpt, no history. */
export function recordOf(details: FailureDetails): FailureRecord {
  const { id, time, storyKey, part, step, what, kind, message, attempt, limit, decision, status } = details;
  return {
    id,
    time,
    ...(storyKey === undefined ? {} : { storyKey }),
    ...(part === undefined ? {} : { part }),
    step,
    what,
    kind,
    message,
    attempt,
    ...(limit === undefined ? {} : { limit }),
    ...(decision === undefined ? {} : { decision }),
    status,
  };
}

/** The filter of `listFailures`. */
export interface FailureFilter {
  open?: boolean;
  story?: string;
  sinceHours?: number;
}

/**
 * The records that are open for the control API (AC-813.3): `retrying` or `waiting`, and also `blocked` while the story
 * is blocked or has a blocked part. The Team Lead keeps its own rule, `openRecordsOf`.
 */
function openForControl(found: readonly LoggedFailure[], blockedStories: ReadonlySet<string>): FailureDetails[] {
  const records = found.map((entry) => entry.details);
  const stillBlocked = records.filter((record) => record.status === 'blocked' && record.storyKey !== undefined && blockedStories.has(record.storyKey));
  return [...openRecordsOf(records), ...stillBlocked];
}

/** Applies the filter, puts the newest record first and keeps at most 200 records. */
export function selectFailures(found: readonly LoggedFailure[], filter: FailureFilter, now: Date, masker: Masker, blockedStories: ReadonlySet<string>): FailureRecord[] {
  const open = new Set(openForControl(found, blockedStories).map((record) => record.id));
  const since = filter.sinceHours === undefined ? undefined : now.getTime() - filter.sinceHours * HOUR_MS;
  return found
    .map((entry) => entry.details)
    .filter((record) => filter.open !== true || open.has(record.id))
    .filter((record) => filter.story === undefined || record.storyKey === filter.story)
    .filter((record) => since === undefined || Date.parse(record.time) >= since)
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .slice(0, MAX_FAILURES)
    .map((record) => maskValue(recordOf(record), masker));
}

/** The details of one record with masked text. The log path is the run directory of the unit, or else the log file that holds the record. */
export function detailsOf(entry: LoggedFailure, masker: Masker): FailureDetails {
  const masked = maskValue(entry.details, masker);
  return { ...masked, logPath: entry.details.logPath ?? entry.file };
}

/** The number of open records of each story. */
export function openCounts(found: readonly LoggedFailure[], blockedStories: ReadonlySet<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of openForControl(found, blockedStories)) {
    if (record.storyKey !== undefined) counts.set(record.storyKey, (counts.get(record.storyKey) ?? 0) + 1);
  }
  return counts;
}
