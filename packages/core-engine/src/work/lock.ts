import { randomUUID } from 'node:crypto';
import { link, readFile, rm, writeFile } from 'node:fs/promises';
import type { Clock } from '@railhand/core-api';
import { errorCode } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import { KeyedMutex } from './keyed-mutex.ts';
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

/** The locks that this process holds, as `<pid>:<lock file>`. */
const owned = new Set<string>();

/** The starts of one process for one lock take turns, so each start sees what the earlier one did. */
const turns = new KeyedMutex();

function ownKey(pid: number, file: string): string {
  return `${String(pid)}:${file}`;
}

/**
 * True when the process of a lock still runs. A lock with the PID of the caller is held only when this process took it: after a crash
 * in a container the new process often has the PID of the old one, for example 1 (AC-802.2).
 */
function isHeld(info: LockInfo, file: string, ownPid: number, isAlive: IsAlive): boolean {
  return info.pid === ownPid ? owned.has(ownKey(ownPid, file)) : isAlive(info.pid);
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
  const file = workPaths(workDir).lockFile;
  const info = await readInfo(file);
  if (info === 'missing') return { state: 'free' };
  if (info === undefined) return { state: 'stale' };
  return { state: isHeld(info, file, process.pid, isAlive) ? 'held' : 'stale', info };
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
      owned.delete(ownKey(info.pid, paths.lockFile));
    },
  };
  return lock;
}

/** What one start needs to take a lock. */
interface Start {
  file: string;
  info: LockInfo;
  isAlive: IsAlive;
  hooks: LockHooks;
}

/** Test seams of `acquireLock`. */
export interface LockHooks {
  /** Runs just before a stale lock is removed. */
  beforeRemove?: () => Promise<void>;
}

/**
 * Removes a stale lock. Only one start at a time does this: it first takes `<lock>.takeover` with an exclusive create, then reads the
 * lock again and removes it only when it is still the stale one. So no start removes the new lock of another start.
 * It returns the PID of a running start that takes the lock over now.
 */
async function removeStale(start: Start, stale: LockInfo | undefined): Promise<number | undefined> {
  const takeover = `${start.file}.takeover`;
  if (!(await createExclusive(takeover, start.info))) {
    const other = await readInfo(takeover);
    if (other === 'missing') return undefined;
    // `owned` has lock files only, and the starts of one process take turns, so a takeover file with the own PID is an old one.
    if (other !== undefined && isHeld(other, takeover, start.info.pid, start.isAlive)) return other.pid;
    // A start that was killed in the middle of a takeover must not stop the later ones.
    await rm(takeover, { force: true });
    return undefined;
  }
  try {
    const again = await readInfo(start.file);
    if (again !== 'missing' && again?.pid === stale?.pid && again?.startedAt === stale?.startedAt) {
      await start.hooks.beforeRemove?.();
      await rm(start.file, { force: true });
    }
  } finally {
    await rm(takeover, { force: true });
  }
  return undefined;
}

async function takeLock(workDir: string, start: Start, clock: Clock): Promise<Lock | { heldBy: number }> {
  const { file, info, isAlive } = start;
  let staleFrom: LockInfo | undefined;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await createExclusive(file, info)) {
      owned.add(ownKey(info.pid, file));
      return makeLock(workDir, info, clock, staleFrom);
    }
    const current = await readInfo(file);
    if (current === 'missing') continue;
    if (current !== undefined && isHeld(current, file, info.pid, isAlive)) return { heldBy: current.pid };
    if (current !== undefined) staleFrom = current;
    const taker = await removeStale(start, current);
    if (taker !== undefined) return { heldBy: taker };
  }
  const last = await readInfo(file);
  return { heldBy: last === 'missing' || last === undefined ? info.pid : last.pid };
}

/**
 * Takes `<workDir>/.lock` with an exclusive create (AC-802.1).
 * When a running process holds it, the result is `{ heldBy: pid }`.
 * When the lock belongs to a process that no longer runs (or the file is broken), it is replaced
 * and the old content is in `staleFrom` (AC-802.2). A lock with the own PID that this process did not take is such a lock too.
 * Two starts at the same moment are safe: only one exclusive create wins, and only one start at a time removes a stale lock.
 */
export async function acquireLock(
  workDir: string,
  pid: number,
  clock: Clock,
  isAlive: IsAlive = isProcessAlive,
  hooks: LockHooks = {},
): Promise<Lock | { heldBy: number }> {
  const file = workPaths(workDir).lockFile;
  const now = clock.now().toISOString();
  const info: LockInfo = { schemaVersion: 1, pid, startedAt: now, heartbeatAt: now };
  return turns.run(ownKey(pid, file), () => takeLock(workDir, { file, info, isAlive, hooks }, clock));
}
