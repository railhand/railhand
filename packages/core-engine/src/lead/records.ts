import { createHash } from 'node:crypto';
import type { ErrorKind, FailureDetails, FailureStatus, FailureWhat } from '@railhand/core-api';
import type { RunLogEvent } from '../log/run-log.ts';
import { unitFamily, whatOf } from './failures.ts';
import type { Failure, OpenRecord } from './types.ts';

/** Where failure records are written. `RunLog` fits it: the story run log, or `process.jsonl` without a story. */
export interface RecordLog {
  append(event: RunLogEvent): Promise<void>;
  /** Hides secrets. `append` masks too, but a text that is cut must be masked before the cut. */
  mask(text: string): string;
}

/** The event kind of a failure record in the run log (AC-706.2). */
export const FAILURE_EVENT = 'failure-record';

const MAX_MESSAGE = 500;

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 10);
}

/** The ID of the record of a failed unit. */
export function failureId(unitId: string): string {
  return `F-${digest(unitId)}`;
}

/** Cuts a message to 500 characters (AC-706.1). The caller masks it first, so the cut cannot divide a secret. */
export function shortMessage(message: string): string {
  return message.length <= MAX_MESSAGE ? message : `${message.slice(0, MAX_MESSAGE - 3)}...`;
}

/** What the first event of a record adds to the failure. */
export interface OpenInput {
  status: FailureStatus;
  attempt: number;
  limit?: number;
  decision?: string;
  what?: FailureWhat;
}

/** Writes the first event of the record of a failure and returns its ID (AC-706.1). */
export async function openFailureRecord(log: RecordLog, failure: Failure, input: OpenInput): Promise<string> {
  const id = failureId(failure.unitId);
  await log.append({
    kind: FAILURE_EVENT,
    recordId: id,
    status: input.status,
    storyKey: failure.storyKey,
    ...(failure.partNumber === undefined ? {} : { part: failure.partNumber }),
    unit: failure.unitId,
    step: failure.step,
    what: input.what ?? whatOf(failure),
    errorKind: failure.kind,
    message: shortMessage(log.mask(failure.message)),
    attempt: input.attempt,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
    ...(input.decision === undefined ? {} : { decision: input.decision }),
    logExcerpt: failure.logExcerpt ?? '',
    ...(failure.runDir === undefined ? {} : { logPath: failure.runDir }),
  });
  return id;
}

/** Writes a later event of a record. The status of a record is its last event (AC-706.2). */
export async function updateFailureRecord(log: RecordLog, recordId: string, status: FailureStatus, extra: { decision?: string; reason?: string; report?: string } = {}): Promise<void> {
  await log.append({ kind: FAILURE_EVENT, recordId, status, ...extra });
}

function text(event: RunLogEvent, key: string): string | undefined {
  const value = event[key];
  return typeof value === 'string' ? value : undefined;
}

function count(event: RunLogEvent, key: string): number | undefined {
  const value = event[key];
  return typeof value === 'number' ? value : undefined;
}

function detailsOf(event: RunLogEvent, id: string, status: FailureStatus): FailureDetails {
  const storyKey = text(event, 'storyKey');
  const part = count(event, 'part');
  const limit = count(event, 'limit');
  const decision = text(event, 'decision');
  const logPath = text(event, 'logPath');
  return {
    id,
    time: text(event, 'time') ?? '',
    ...(storyKey === undefined ? {} : { storyKey }),
    ...(part === undefined ? {} : { part }),
    step: text(event, 'step') ?? '',
    what: (text(event, 'what') ?? 'error') as FailureWhat,
    kind: (text(event, 'errorKind') ?? 'unknown') as ErrorKind,
    message: text(event, 'message') ?? '',
    attempt: count(event, 'attempt') ?? 1,
    ...(limit === undefined ? {} : { limit }),
    ...(decision === undefined ? {} : { decision }),
    status,
    logExcerpt: text(event, 'logExcerpt') ?? '',
    ...(logPath === undefined ? {} : { logPath }),
    history: [],
  };
}

/** Folds the events of failure records into records. The status of a record is its last event (AC-706.2). */
export function readFailureRecords(events: readonly RunLogEvent[]): FailureDetails[] {
  const records = new Map<string, FailureDetails>();
  for (const event of events) {
    const id = text(event, 'recordId');
    const status = text(event, 'status') as FailureStatus | undefined;
    if (event.kind !== FAILURE_EVENT || id === undefined || status === undefined) continue;
    const time = text(event, 'time') ?? '';
    const decision = text(event, 'decision');
    const reason = text(event, 'reason');
    const report = text(event, 'report');
    const record = records.get(id) ?? detailsOf(event, id, status);
    records.set(id, record);
    record.status = status;
    if (decision !== undefined) record.decision = decision;
    if (report !== undefined) record.report = report;
    record.history.push({ time, status, ...(decision === undefined ? {} : { decision }), ...(reason === undefined ? {} : { reason }) });
  }
  return [...records.values()];
}

/** The records that are not closed: `retrying` or `waiting`. */
export function openRecordsOf(records: readonly FailureDetails[]): FailureDetails[] {
  return records.filter((record) => record.status === 'retrying' || record.status === 'waiting');
}

/** The open records with their unit family, from the raw events. `decide` closes them when the unit ended well. */
export function openRecordRefs(events: readonly RunLogEvent[]): OpenRecord[] {
  const refs = new Map<string, { family: string; time: string; status: FailureStatus }>();
  for (const event of events) {
    const id = text(event, 'recordId');
    const status = text(event, 'status') as FailureStatus | undefined;
    if (event.kind !== FAILURE_EVENT || id === undefined || status === undefined) continue;
    const unit = text(event, 'unit');
    const old = refs.get(id);
    refs.set(id, { family: old?.family ?? (unit === undefined ? '' : unitFamily(unit)), time: old?.time ?? text(event, 'time') ?? '', status });
  }
  return [...refs.entries()].filter(([, ref]) => (ref.status === 'retrying' || ref.status === 'waiting') && ref.family !== '').map(([id, ref]) => ({ id, family: ref.family, time: ref.time, status: ref.status as 'retrying' | 'waiting' }));
}

const END_OF_STORY = {
  DONE: { status: 'resolved', reason: 'The story is done.' },
  CANCELLED: { status: 'cancelled', reason: 'The story was cancelled.' },
} as const;

/**
 * Closes the failure records that are still open when a story ends: `resolved` for `DONE` (AC-706.5) and `cancelled` for
 * `CANCELLED` (AC-706.4). The Team Lead never reads a finished story again, so nothing else would close them.
 */
export async function closeRecordsOfEnd(log: RecordLog, events: readonly RunLogEvent[], end: keyof typeof END_OF_STORY): Promise<void> {
  const { status, reason } = END_OF_STORY[end];
  for (const record of openRecordsOf(readFailureRecords(events))) {
    await updateFailureRecord(log, record.id, status, { reason });
  }
}
