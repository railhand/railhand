import { join } from 'node:path';
import type { Clock } from '@railhand/core-api';
import { z } from 'zod';
import { readJsonFile } from '../actions/json-file.ts';
import type { LeadStatusData } from '../commands/lead-status.ts';
import type { BreakerState, ReadyUnit, RunningUnit } from '../lead/types.ts';
import { atomicWrite } from '../platform/files.ts';
import { inspectLock } from '../work/lock.ts';
import type { IsAlive } from '../work/lock.ts';

/** The file in the work folder that a running process writes after each tick. `railhand lead status` reads it (AC-707.3). */
export const STATUS_FILE = 'lead-status.json';

/** What only a running process knows: the running units, the queue with the ready times and the breakers. */
export interface StatusSnapshot {
  schemaVersion: 1;
  /** The process that wrote the snapshot. */
  pid: number;
  /** UTC time of the write. */
  time: string;
  running: RunningUnit[];
  queue: ReadyUnit[];
  breakers: BreakerState[];
}

const SnapshotSchema = z.looseObject({
  schemaVersion: z.literal(1),
  pid: z.number(),
  time: z.string(),
  running: z.custom<RunningUnit[]>(Array.isArray).default([]),
  queue: z.custom<ReadyUnit[]>(Array.isArray).default([]),
  breakers: z.custom<BreakerState[]>(Array.isArray).default([]),
});

/** The part of the orchestrator that the snapshot needs. `Orchestrator` fits it. */
export interface StatusSource {
  readonly waiting?: readonly ReadyUnit[];
  readonly engine?: { running: { list(): RunningUnit[] }; breakers: { states(): BreakerState[] } };
}

/** Writes the snapshot. A source without an engine (a test fake) writes nothing. */
export async function writeStatusSnapshot(workDir: string, source: StatusSource, pid: number, clock: Clock): Promise<void> {
  if (source.engine === undefined) return;
  const snapshot: StatusSnapshot = { schemaVersion: 1, pid, time: clock.now().toISOString(), running: source.engine.running.list(), // The actions of a ready unit can be large and hold story text. The status needs only the facts of the queue line.
    queue: (source.waiting ?? []).map((unit) => ({ ...unit, actions: [] })), breakers: source.engine.breakers.states() };
  await atomicWrite(join(workDir, STATUS_FILE), JSON.stringify(snapshot));
}

/** The snapshot is only a help for `lead status`: a missing or broken file is the same as no snapshot. */
async function readSnapshot(workDir: string): Promise<StatusSnapshot | undefined> {
  return readJsonFile(join(workDir, STATUS_FILE), SnapshotSchema).catch(() => undefined);
}

/** What `mergeLiveStatus` needs. */
export interface LiveOptions {
  workDir: string;
  clock: Clock;
  /** The poll interval of `serve` in seconds. The snapshot is old after three polls (and at least two minutes). */
  pollSeconds: number;
  isAlive?: IsAlive;
}

const BREAKERS_NOTE = 'The breaker states come from breakers.json.';
const NO_PROCESS = `No running railhand process holds the lock of this work folder. The running units and the times since when a unit is ready live only in the memory of a running "serve" process, so they are shown as empty. Blocked parts, waits and failures come from the saved story records and run logs. ${BREAKERS_NOTE}`;

/**
 * Adds the live data of a running `serve` process to the status that was read from the saved state. It uses the snapshot only when
 * the lock is held by a process that runs, the snapshot is from that process and it is not old. Otherwise a note says what is missing.
 */
export async function mergeLiveStatus(data: LeadStatusData, options: LiveOptions): Promise<LeadStatusData> {
  const lock = await inspectLock(options.workDir, options.isAlive).catch(() => ({ state: 'free' as const }));
  if (lock.state !== 'held' || lock.info === undefined) return { ...data, notes: [NO_PROCESS] };
  const snapshot = await readSnapshot(options.workDir);
  const maxAgeMs = Math.max(120_000, options.pollSeconds * 3000);
  const age = snapshot === undefined ? Number.POSITIVE_INFINITY : options.clock.now().getTime() - Date.parse(snapshot.time);
  if (snapshot?.pid !== lock.info.pid || age > maxAgeMs) {
    return { ...data, notes: [`The process with PID ${String(lock.info.pid)} holds the lock, but it has no recent status snapshot (${STATUS_FILE}). The running units and the times since when a unit is ready are shown as empty. ${BREAKERS_NOTE}`] };
  }
  return { ...data, running: snapshot.running, queue: snapshot.queue, breakers: snapshot.breakers, notes: [`Live data of the process with PID ${String(snapshot.pid)}, written at ${snapshot.time}.`] };
}
