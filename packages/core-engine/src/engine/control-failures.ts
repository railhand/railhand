import { readdir } from 'node:fs/promises';
import type { FailureDetails, FailureRecord, StateStore, StoryRecord } from '@railhand/core-api';
import { openRecordsOf, readFailureRecords } from '../lead/records.ts';
import { lastResume, partResumes } from '../lead/snapshot.ts';
import { maskValue } from '../log/mask.ts';
import type { Masker } from '../log/mask.ts';
import { readRunLog } from '../log/run-log.ts';
import type { WorkPaths } from '../work/layout.ts';
import { isBlockedNow } from './control-stories.ts';

/** The most records that `listFailures` returns (FR-706, core-api section 3.7). */
export const MAX_FAILURES = 200;

const HOUR_MS = 3_600_000;

/** A failure record and the log file that holds it. */
export interface LoggedFailure {
  details: FailureDetails;
  file: string;
  /** The time of the last `resume` of each part in this log. */
  partResumed: ReadonlyMap<number, string>;
}

/** The facts of a story that tell which of its failure records are open (AC-813.3). */
export interface StoryFailureFacts {
  /** The story is `DONE` or `CANCELLED`. */
  finished: boolean;
  /** The story is `BLOCKED` or has a blocked part. */
  blocked: boolean;
  blockedParts: ReadonlySet<number>;
  /** The time of the last `resume` of the story. */
  resumed?: string;
  partResumed: ReadonlyMap<number, string>;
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
    const partResumed = partResumes(events);
    for (const details of readFailureRecords(events)) found.push({ details, file, partResumed });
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

function factsOf(record: StoryRecord, partResumed: ReadonlyMap<number, string>): StoryFailureFacts {
  const blockedParts = record.parts.filter((part) => part.removed !== true && part.state === 'BLOCKED').map((part) => part.number);
  const resumed = lastResume(record);
  return {
    finished: record.state === 'DONE' || record.state === 'CANCELLED',
    blocked: isBlockedNow(record),
    blockedParts: new Set(blockedParts),
    ...(resumed === undefined ? {} : { resumed }),
    partResumed,
  };
}

/**
 * Reads the facts of each story that has a record which can be open. `listActive` has no `DONE` story, so each story is loaded
 * by its key. A story that cannot be read has no facts.
 */
export async function readStoryFacts(state: StateStore, found: readonly LoggedFailure[]): Promise<Map<string, StoryFailureFacts>> {
  const facts = new Map<string, StoryFailureFacts>();
  const read = new Set<string>();
  for (const { details, partResumed } of found) {
    const { storyKey, status } = details;
    if (storyKey === undefined || read.has(storyKey) || status === 'resolved' || status === 'cancelled') continue;
    read.add(storyKey);
    const record = await state.load(storyKey).catch(() => undefined);
    if (record !== undefined) facts.set(storyKey, factsOf(record, partResumed));
  }
  return facts;
}

/** True when the part of the record, or the story for a record without a part, is blocked now by a block after its last `resume`. */
function stillBlocked(record: FailureDetails, story: StoryFailureFacts): boolean {
  const { part } = record;
  if (part === undefined ? !story.blocked : !story.blockedParts.has(part)) return false;
  const resumed = part === undefined ? story.resumed : story.partResumed.get(part);
  if (resumed === undefined) return true;
  const blockedAt = record.history.findLast((event) => event.status === 'blocked')?.time ?? record.time;
  return Date.parse(blockedAt) > Date.parse(resumed);
}

/**
 * The records that are open for the control API (AC-813.3). A record of a `DONE` or `CANCELLED` story is never open. Else a record
 * is open when it is `retrying` or `waiting`, or `blocked` by the current block. The Team Lead keeps its own rule, `openRecordsOf`.
 */
function openForControl(found: readonly LoggedFailure[], facts: ReadonlyMap<string, StoryFailureFacts>): FailureDetails[] {
  const records = found.map((entry) => entry.details);
  const notClosed = new Set(openRecordsOf(records));
  return records.filter((record) => {
    const story = record.storyKey === undefined ? undefined : facts.get(record.storyKey);
    if (story?.finished === true) return false;
    return notClosed.has(record) || (record.status === 'blocked' && story !== undefined && stillBlocked(record, story));
  });
}

/** Applies the filter, puts the newest record first and keeps at most 200 records. */
export function selectFailures(found: readonly LoggedFailure[], filter: FailureFilter, now: Date, masker: Masker, facts: ReadonlyMap<string, StoryFailureFacts>): FailureRecord[] {
  const open = new Set(openForControl(found, facts).map((record) => record.id));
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
export function openCounts(found: readonly LoggedFailure[], facts: ReadonlyMap<string, StoryFailureFacts>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of openForControl(found, facts)) {
    if (record.storyKey !== undefined) counts.set(record.storyKey, (counts.get(record.storyKey) ?? 0) + 1);
  }
  return counts;
}
