import { randomBytes } from 'node:crypto';
import { watch } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { Masker } from '../log/mask.ts';
import { atomicWrite } from '../platform/files.ts';
import { workPaths } from './layout.ts';
import type { IsAlive, LockInfo } from './lock.ts';
import { acquireLock, inspectLock, isProcessAlive } from './lock.ts';

/** What the command prints when it only saved a request (AC-802.3). */
export const QUEUED_MESSAGE = 'Request saved, serve handles it at the next tick';

/** A command that a person gave while another process holds the lock. */
export interface CommandRequest {
  schemaVersion: 1;
  command: string;
  args: string[];
  user: string;
  /** UTC time with `Z`. */
  time: string;
}

/** The file name `<UTC time>-<random>.json`. The time has no colons, so the name is valid on Windows. */
export function requestFileName(timeIso: string): string {
  const compact = timeIso.replaceAll('-', '').replaceAll(':', '');
  return `${compact}-${randomBytes(4).toString('hex')}.json`;
}

/** Writes a request file atomically and returns its path (AC-802.3). */
export async function writeRequest(workDir: string, request: CommandRequest): Promise<string> {
  const file = join(workPaths(workDir).requestsDir, requestFileName(request.time));
  await atomicWrite(file, JSON.stringify(request));
  return file;
}

function parseRequest(text: string): CommandRequest {
  const value = JSON.parse(text) as Partial<CommandRequest> | null;
  if (value === null || typeof value !== 'object') throw new Error('The request is not a JSON object');
  if (value.schemaVersion !== 1) throw new Error(`Unknown schemaVersion ${String(value.schemaVersion)}`);
  const { command, args, user, time } = value;
  if (typeof command !== 'string' || command === '') throw new Error('The request has no command');
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) throw new Error('The request args must be a list of text');
  if (typeof user !== 'string' || typeof time !== 'string') throw new Error('The request needs user and time');
  return { schemaVersion: 1, command, args, user, time };
}

/** The result of one handled request file. */
export interface DrainResult {
  name: string;
  status: 'done' | 'failed';
}

/** Reads a request name list in name order. Only `*.json` files count. */
async function requestNames(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((name) => name.endsWith('.json')).sort();
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

/** A handler throws it when a request cannot run yet. The file stays in `requests/`, and a later tick handles it. */
export class RequestLater extends Error {}

/**
 * Handles each valid request file once, in name order (AC-802.5). A handled file moves to `requests/done/`
 * with the result, a bad file or a failed handler moves to `requests/failed/` with the reason.
 * A file whose name is already in `done/` (a crash between the copy and the delete) is only removed.
 */
export async function drainRequests(
  workDir: string,
  handle: (request: CommandRequest, name: string) => Promise<unknown>,
  clock: Clock,
  masker: Masker = new Masker(),
): Promise<DrainResult[]> {
  const paths = workPaths(workDir);
  const results: DrainResult[] = [];
  for (const name of await requestNames(paths.requestsDir)) {
    const source = join(paths.requestsDir, name);
    const doneFile = join(paths.requestsDoneDir, name);
    if (await exists(doneFile)) {
      await rm(source, { force: true });
      continue;
    }
    const raw = await readFile(source, 'utf8');
    const handledAt = clock.now().toISOString();
    try {
      const request = parseRequest(raw);
      const result = await handle(request, name);
      await atomicWrite(doneFile, JSON.stringify({ schemaVersion: 1, request, result: result ?? null, handledAt }));
      results.push({ name, status: 'done' });
    } catch (error) {
      if (error instanceof RequestLater) continue;
      const reason = masker.mask(errorMessage(error));
      await atomicWrite(join(paths.requestsFailedDir, name), JSON.stringify({ schemaVersion: 1, raw: masker.mask(raw), reason, failedAt: handledAt }));
      results.push({ name, status: 'failed' });
    }
    await rm(source, { force: true });
  }
  return results;
}

/** How the lock treats a command (AC-802.3, AC-802.4). */
export type CommandClass = 'queue' | 'read-only' | 'other';

const QUEUED = new Set(['check', 'start', 'review', 'resume', 'cancel', 'cleanup', 'knowledge refresh', 'knowledge clear']);
const READ_ONLY = new Set([
  'lead status', 'knowledge show', 'config show', 'config schema', 'best-practices status', 'plugin list', 'doctor', 'health',
]);

/**
 * Sorts a command (for example `resume` or `knowledge refresh`) into a class.
 * `queue` commands wait in `requests/` while a process holds the lock. `read-only` commands never take the lock.
 * Other commands (`serve`, `run-once`, `plugin add`, `best-practices update`) manage the lock themselves or need none.
 */
export function classifyCommand(command: string): CommandClass {
  if (QUEUED.has(command)) return 'queue';
  return READ_ONLY.has(command) ? 'read-only' : 'other';
}

/** Input of `dispatchCommand`. */
export interface DispatchOptions<T> {
  workDir: string;
  command: string;
  args: string[];
  user: string;
  clock: Clock;
  pid: number;
  /** Gets `staleFrom` when it took over the lock of a process that no longer runs (AC-802.2), so it can record the crash. */
  act: (lock: { staleFrom?: LockInfo }) => Promise<T>;
  isAlive?: IsAlive;
}

/** The result of `dispatchCommand`. */
export type DispatchOutcome<T> = { outcome: 'queued'; file: string } | { outcome: 'done'; result: T };

/**
 * Runs a command by the rules of FR-802. A read-only or other command runs at once without the lock.
 * A `queue` command writes a request file when a process holds the lock. Otherwise it takes the lock,
 * acts and releases the lock, also when the action fails.
 */
export async function dispatchCommand<T>(options: DispatchOptions<T>): Promise<DispatchOutcome<T>> {
  if (classifyCommand(options.command) !== 'queue') return { outcome: 'done', result: await options.act({}) };
  const isAlive = options.isAlive ?? isProcessAlive;
  const queue = async (): Promise<DispatchOutcome<T>> => ({
    outcome: 'queued',
    file: await writeRequest(options.workDir, {
      schemaVersion: 1,
      command: options.command,
      args: options.args,
      user: options.user,
      time: options.clock.now().toISOString(),
    }),
  });
  if ((await inspectLock(options.workDir, isAlive)).state === 'held') return queue();
  const lock = await acquireLock(options.workDir, options.pid, options.clock, isAlive);
  if ('heldBy' in lock) return queue();
  try {
    return { outcome: 'done', result: await options.act(lock.staleFrom === undefined ? {} : { staleFrom: lock.staleFrom }) };
  } finally {
    await lock.release();
  }
}

/** Test seams of `watchRequests`. */
export interface WatchOptions {
  /** Default `fs.watch`. */
  watch?: (dir: string, listener: () => void) => { close: () => void; on: (event: 'error', listener: () => void) => unknown };
  /** How often the folder is read for a new file, in milliseconds. */
  recheckMs?: number;
}

const RECHECK_MS = 1000;

/**
 * Calls `onChange` when something happens in `requests/`, so `serve` can wake a tick (AC-802.5). The file events of the system can
 * be lost, on macOS above all right after the watch starts. So the folder is also read every second, and a new request file calls
 * `onChange` too. Else `serve` would see it only at its next poll. Returns a function that stops the watch.
 */
export async function watchRequests(workDir: string, onChange: () => void, options: WatchOptions = {}): Promise<() => void> {
  const dir = workPaths(workDir).requestsDir;
  await mkdir(dir, { recursive: true });
  // The files that are here now are handled by the first tick. Read them before the watch starts, so no later file is in this list.
  let known = new Set(await requestNames(dir));
  const watcher = (options.watch ?? watch)(dir, () => {
    onChange();
  });
  watcher.on('error', () => undefined);
  let stopped = false;
  const recheck = setInterval(() => {
    void requestNames(dir).then((names) => {
      const added = names.some((name) => !known.has(name));
      known = new Set(names);
      if (added && !stopped) onChange();
    });
  }, options.recheckMs ?? RECHECK_MS);
  // The watcher keeps the process running, not this timer.
  recheck.unref();
  return () => {
    stopped = true;
    clearInterval(recheck);
    watcher.close();
  };
}
