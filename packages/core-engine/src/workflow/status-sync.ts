import type { Signal, StoryRecord } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { marker, partMarker, subTaskKeyOf } from './ids.ts';

/**
 * The tracker status is a copy of the state in the record. A status write can fail after the state was saved. The open write is kept
 * in `due` of the record, so `decide` sends it again (AC-317.3 and principle 4 of the workflow). Each mark has the time it was made.
 */

/** The status of this issue (a story or a sub-task) is not in the tracker yet. */
export function statusMark(issueKey: string): string {
  return `${issueKey}:status-sync`;
}

/** A request of a person was used, and the tracker did not clear it yet. */
export function usedRequestMark(storyKey: string): string {
  return `${storyKey}:used-request`;
}

/** This issue began to wait for a `resume` (blocked or reviewed) after the request was used, so that request must not resume it. */
export function laterBlockMark(issueKey: string): string {
  return `${issueKey}:blocked-later`;
}

/** The reason of the state change that a `resume` of a reviewed story makes (FR-320). */
export const REVIEW_AGAIN = 'resume, review again';

/** What a state change means for the marks. */
export interface StatusChange {
  /** The state change answers a request of a person (AC-317.3). */
  usesRequest: boolean;
  /** The story or the part goes to a state that a `resume` leaves: `BLOCKED` or `REVIEWED`. */
  blocks: boolean;
  /** UTC time. */
  time: string;
}

/**
 * Adds the marks of a state change to the record. It runs in the same save as the change, so a kill cannot lose them.
 * `issueKey` is the issue whose status is written after the save, or `undefined` for a part without a sub-task.
 */
export function markStatusChange(record: StoryRecord, issueKey: string | undefined, change: StatusChange): void {
  const add = (unit: string): void => {
    record.due = [...record.due.filter((entry) => entry.unit !== unit), { unit, time: change.time }];
  };
  if (issueKey !== undefined) {
    add(statusMark(issueKey));
    if (change.blocks && record.due.some((entry) => entry.unit === usedRequestMark(record.key))) add(laterBlockMark(issueKey));
  }
  if (change.usesRequest) add(usedRequestMark(record.key));
}

/** True while a status of the story or of one of its parts is not in the tracker. */
export function hasOpenStatus(record: StoryRecord): boolean {
  return record.due.some((entry) => entry.unit.endsWith(':status-sync'));
}

/** Removes the mark of a status that is in the tracker now. */
export function markStatusWritten(record: StoryRecord, issueKey: string): void {
  record.due = record.due.filter((entry) => entry.unit !== statusMark(issueKey));
}

/** Removes the marks of a used request, after the tracker was asked to clear it. */
export function markRequestCleared(record: StoryRecord): void {
  const own = usedRequestMark(record.key);
  record.due = record.due.filter((entry) => entry.unit !== own && !entry.unit.endsWith(':blocked-later'));
}

/**
 * True when a `resume` signal may resume this issue. An issue that began to wait after a request was used needs a signal that is
 * newer than that, so the old request does not resume it.
 */
export function mayResume(record: StoryRecord, issueKey: string, signals: readonly Signal[]): boolean {
  const blocked = record.due.find((entry) => entry.unit === laterBlockMark(issueKey))?.time;
  return signals.some((signal) => signal.kind === 'resume' && (blocked === undefined || (signal.at !== undefined && Date.parse(signal.at) > Date.parse(blocked))));
}

function partSyncs(record: StoryRecord, open: ReadonlySet<string>, actions: readonly Action[]): Action[] {
  return record.parts.flatMap((part): Action[] => {
    const writes = actions.some((action) => action.kind === 'set-part-state' && action.part === part.number);
    if (writes || !open.has(statusMark(subTaskKeyOf(record.key, part)))) return [];
    const idempotencyKey = partMarker(record.key, 'status-sync', part.number, record.history.length);
    return [{ kind: 'set-part-state', partKey: part.number, storyKey: record.key, part: part.number, to: part.state, reason: 'status sync', sync: true, idempotencyKey }];
  });
}

/**
 * The writes of the statuses that are still open. They go after the other actions, so a write that fails again does not stop them.
 * A state change in the actions writes the newest status itself.
 */
export function statusSyncs(record: StoryRecord, actions: readonly Action[]): Action[] {
  const open = new Set(record.due.map((entry) => entry.unit));
  const parts = partSyncs(record, open, actions);
  if (!open.has(statusMark(record.key)) || actions.some((action) => action.kind === 'set-state')) return parts;
  const idempotencyKey = marker(record.key, 'status-sync', record.history.length);
  return [...parts, { kind: 'set-state', storyKey: record.key, to: record.state, reason: 'status sync', sync: true, idempotencyKey }];
}
