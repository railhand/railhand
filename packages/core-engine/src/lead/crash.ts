import { errorMessage } from '@railhand/core-api';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type { LockInfo } from '../work/lock.ts';
import { readRunLog } from '../log/run-log.ts';
import type { RunLogEvent } from '../log/run-log.ts';
import { workPaths } from '../work/layout.ts';
import { FAILURE_EVENT, shortMessage } from './records.ts';
import type { RecordLog } from './records.ts';

/** The units that an event list shows as started and not ended. The newest event of a unit decides. */
export function runningUnitsOf(events: readonly RunLogEvent[]): string[] {
  const running = new Set<string>();
  for (const event of events) {
    const unit = event.unit;
    if (typeof unit !== 'string') continue;
    if (event.kind === 'agent-run' || event.kind === 'unit-start') running.add(unit);
    if (event.kind === 'agent-run-end' || event.kind === 'unit-end') running.delete(unit);
  }
  return [...running];
}

/** Finds the units that were running when the last process stopped, from the run logs of all stories. */
export async function scanRunningUnits(workDir: string): Promise<string[]> {
  const paths = workPaths(workDir);
  const names = await readdir(paths.storiesDir).catch(() => [] as string[]);
  const units: string[] = [];
  for (const name of names.sort()) units.push(...runningUnitsOf(await readRunLog(paths.runLog(name)).catch(() => [])));
  return units;
}

/** What `recordProcessCrash` returns, for the notification of kind `process-crash`. */
export interface ProcessCrash {
  recordId: string;
  message: string;
  heartbeat: string;
  units: string[];
}

/**
 * Writes the record of a process crash (AC-706.3). `stale` is `Lock.staleFrom`, the lock of the process that no longer runs.
 * The record has the time of the last heartbeat and the units that were running.
 */
export async function recordProcessCrash(log: RecordLog, stale: LockInfo, units: readonly string[]): Promise<ProcessCrash> {
  const recordId = `P-${String(stale.pid)}-${stale.startedAt.replaceAll(/[^0-9]/g, '')}`;
  const message = `The process ${String(stale.pid)} stopped without a clean exit. Last heartbeat: ${stale.heartbeatAt}.`;
  await log.append({
    kind: FAILURE_EVENT,
    recordId,
    status: 'resolved',
    step: 'process',
    what: 'process crash',
    errorKind: 'unknown',
    message,
    attempt: 1,
    decision: 'restart',
    heartbeat: stale.heartbeatAt,
    pid: stale.pid,
    units: [...units],
    logExcerpt: '',
  });
  return { recordId, message, heartbeat: stale.heartbeatAt, units: [...units] };
}

/** The ways that a process can end by a program error. */
export type UncaughtOrigin = 'uncaughtException' | 'unhandledRejection';

/** Writes an uncaught error with its stack trace to the process log (AC-706.3). */
export async function recordUncaught(log: RecordLog, error: unknown, origin: UncaughtOrigin): Promise<void> {
  const message = errorMessage(error);
  const stack = error instanceof Error ? (error.stack ?? '') : '';
  await log.append({
    kind: FAILURE_EVENT,
    recordId: `U-${randomUUID().slice(0, 8)}`,
    status: 'blocked',
    step: 'process',
    what: 'process crash',
    errorKind: 'unknown',
    message: shortMessage(log.mask(message)),
    attempt: 1,
    origin,
    logExcerpt: stack,
  });
}

/** The small part of `process` that `installCrashHandlers` uses. */
export interface CrashProcess {
  on(event: UncaughtOrigin, handler: (error: unknown) => void): unknown;
  exit(code: number): void;
}

/**
 * Makes the process write the error to the process log before it exits (AC-706.3).
 * The write finishes first, then the process exits with code 1.
 */
export function installCrashHandlers(log: RecordLog, proc: CrashProcess): void {
  const handler = (origin: UncaughtOrigin) => (error: unknown) => {
    void recordUncaught(log, error, origin).finally(() => {
      proc.exit(1);
    });
  };
  proc.on('uncaughtException', handler('uncaughtException'));
  proc.on('unhandledRejection', handler('unhandledRejection'));
}
