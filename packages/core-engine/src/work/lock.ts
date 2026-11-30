import { randomUUID } from 'node:crypto';
import { link, readFile, rm, writeFile } from 'node:fs/promises';
import type { Clock } from '@railhand/core-api';
import { errorCode } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import { workPaths } from './layout.ts';

/** Exit code when another process holds the lock (AC-802.1). */
export const EXIT_LOCK_HELD = 1;

/** The content of `<workDir>/.lock`. */
export interface LockInfo {
  schemaVersion: 1;
  pid: number;
  startedAt: string;
  heartbeatAt: string;
}

/** A lock that this process holds. */
export interface Lock {
  info: LockInfo;
  /** The old lock of a process that no longer ran. The Team Lead records a process crash from it (AC-802.2). */
  staleFrom?: LockInfo;
  /** Writes the heartbeat time to the lock and to `<workDir>/heartbeat` (AC-807.2). */
  heartbeat(): Promise<void>;
  /** Removes the lock when it is still ours. It is safe to call twice. */
  release(): Promise<void>;
}

/** Tells whether a process runs. */
export type IsAlive = (pid: number) => boolean;

/** True when the process exists. A process of another user (`EPERM`) also exists. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === 'EPERM';
  }
}

/** The message for exit code 1 when the lock is held. */
export function lockHeldMessage(pid: number): string {
  return `Another railhand process (PID ${String(pid)}) holds the work folder lock. Stop it first, or use a request command while it runs.`;
}

function parseInfo(text: string): LockInfo | undefined {
  try {
    const value = JSON.parse(text) as Partial<LockInfo> | null;
    if (value === null || typeof value !== 'object') return undefined;
    if (typeof value.pid !== 'number' || !Number.isInteger(value.pid)) return undefined;
    return {
      schemaVersion: 1,
      pid: value.pid,
      startedAt: value.startedAt ?? '',
      heartbeatAt: value.heartbeatAt ?? '',
    };
  } catch {
    return undefined;
  }
}

async function readInfo(file: string): Promise<LockInfo | undefined | 'missing'> {
  try {
    return parseInfo(await readFile(file, 'utf8'));
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return 'missing';
    throw error;
  }
}

/** The state of the lock, without taking it. Used by commands that queue a request (AC-802.3). */
export async function inspectLock(
  workDir: string,
  isAlive: IsAlive = isProcessAlive,
): Promise<{ state: 'free' | 'held' | 'stale'; info?: LockInfo }> {
  const info = await readInfo(workPaths(workDir).lockFile);
  if (info === 'missing') return { state: 'free' };
  if (info === undefined) return { state: 'stale' };
  return { state: isAlive(info.pid) ? 'held' : 'stale', info };
}

/**
 * Creates the lock file with its full content at once (TC-803).
 * The content goes to a temp file first, then a hard link gives it the lock name.
 * `link` fails when the name exists, so one start wins, and no reader sees an empty lock file.
 */
async function createExclusive(file: string, info: LockInfo): Promise<boolean> {
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(info), { flag: 'wx' });
  try {
    await link(temp, file);
    return true;
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false;
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}

function makeLock(workDir: string, info: LockInfo, clock: Clock, staleFrom?: LockInfo): Lock {
  const paths = workPaths(workDir);
  const lock: Lock = {
    info,
    ...(staleFrom === undefined ? {} : { staleFrom }),
    async heartbeat() {
      const time = clock.now().toISOString();
      lock.info = { ...lock.info, heartbeatAt: time };
      await atomicWrite(paths.lockFile, JSON.stringify(lock.info));
      await atomicWrite(paths.heartbeatFile, time + '\n');
    },
    async release() {
      const current = await readInfo(paths.lockFile);
      if (current !== 'missing' && current?.pid === info.pid) await rm(paths.lockFile, { force: true });
    },
  };
  return lock;
}

/**
 * Takes `<workDir>/.lock` with an exclusive create (AC-802.1).
 * When a running process holds it, the result is `{ heldBy: pid }`.
 * When the lock belongs to a process that no longer runs (or the file is broken), it is replaced
 * and the old content is in `staleFrom` (AC-802.2). The check and the removal of a stale lock
 * have a very small time window. Two starts at the same moment are safe, because only one exclusive create wins.
 */
export async function acquireLock(
  workDir: string,
  pid: number,
  clock: Clock,
  isAlive: IsAlive = isProcessAlive,
): Promise<Lock | { heldBy: number }> {
  const file = workPaths(workDir).lockFile;
  const now = clock.now().toISOString();
  const info: LockInfo = { schemaVersion: 1, pid, startedAt: now, heartbeatAt: now };
  let staleFrom: LockInfo | undefined;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await createExclusive(file, info)) return makeLock(workDir, info, clock, staleFrom);
    const current = await readInfo(file);
    if (current === 'missing') continue;
    if (current !== undefined && isAlive(current.pid)) return { heldBy: current.pid };
    if (current !== undefined) staleFrom = current;
    const again = await readInfo(file);
    if (again !== 'missing' && again?.pid === current?.pid) await rm(file, { force: true });
  }
  const last = await readInfo(file);
  return { heldBy: last === 'missing' || last === undefined ? pid : last.pid };
}
