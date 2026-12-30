import type { Clock } from '@railhand/core-api';
import { errorMessage } from '@railhand/core-api';
import { writeStatusSnapshot } from '../engine/status-snapshot.ts';
import type { StatusSource } from '../engine/status-snapshot.ts';
import type { Logger } from '../log/logger.ts';
import type { Lock } from '../work/lock.ts';
import { watchRequests } from '../work/requests.ts';

/** The exit code after SIGINT (AC-801.2). */
export const EXIT_SIGINT = 130;

/** How long the stop of the running units may take. The whole shutdown ends within 25 seconds (AC-807.3). */
export const STOP_TIMEOUT_MS = 20_000;

const DAY_MS = 86_400_000;

/** The part of the orchestrator that `serve` uses. */
export interface ServeOrchestrator extends StatusSource {
  tick(options?: { poll?: boolean }): Promise<unknown>;
  /** More ticks while the last one ran actions and no unit runs. The `Orchestrator` has it. */
  followUp?(): Promise<number>;
  wake(): void;
  stop(): Promise<void>;
}

/** The signals that stop `serve`. */
export type StopSignal = 'SIGINT' | 'SIGTERM';

/** The part of `process` that `serve` uses for signals. A test gives an `EventEmitter`. */
export interface SignalSource {
  on(name: StopSignal, handler: () => void): unknown;
  off(name: StopSignal, handler: () => void): unknown;
}

/** The web page of the `web-ui` module. `webHookOf` (`web.ts`) makes it: `start` calls `WebUi.start(control, auth)` after the start checks. */
export interface WebHook {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** What `runServe` needs. */
export interface ServeDeps {
  orch: ServeOrchestrator;
  lock: Pick<Lock, 'heartbeat' | 'release'>;
  clock: Clock;
  workDir: string;
  /** The poll interval of the tracker in seconds (AC-807.1). */
  pollSeconds: number;
  signals: SignalSource;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** Runs once after the first tick and then once a day (AC-810.1). */
  retention?: () => Promise<unknown>;
  /** Runs after each tick: the cleanup of finished stories (AC-816.8). */
  cleanup?: () => Promise<unknown>;
  /** Default `watchRequests`. A test gives its own. */
  watch?: (workDir: string, onChange: () => void) => Promise<() => void>;
  /** The web page, when the config has a `web` block (AC-813.2). */
  web?: WebHook;
  /** The process ID in the status snapshot. Default `process.pid`. It must be the PID of the lock. */
  pid?: number;
  /** The time that the whole stop may take: the running tick, the units and the web page. Default `STOP_TIMEOUT_MS`. */
  stopTimeoutMs?: number;
  /** Called when the stop took too long. The lock is released but work still runs, so the caller must end the process. */
  onStopCut?: () => void;
}

/** Runs one step of the loop. A failure is logged and never ends `serve`. */
async function guarded(deps: ServeDeps, what: string, step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch (error) {
    deps.logger.error(what, { error: errorMessage(error) });
  }
}

interface StopState {
  controller: AbortController;
  reason?: StopSignal;
  stopping?: Promise<void>;
  /** True when the time limit of the stop passed. */
  cut?: boolean;
}

/**
 * The time limit of the stop (AC-807.3). It starts at the stop signal and then gives `false`. Without a signal it never ends.
 * `done` cancels the timer.
 */
function stopDeadline(deps: ServeDeps, stop: AbortSignal, done: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    stop.addEventListener('abort', () => {
      deps.clock.sleep(deps.stopTimeoutMs ?? STOP_TIMEOUT_MS, done).then(() => { resolve(false); }, () => undefined);
    }, { once: true });
  });
}

function listen(deps: ServeDeps, state: StopState): Map<StopSignal, () => void> {
  const handlers = new Map<StopSignal, () => void>();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    const handler = (): void => {
      state.reason ??= name;
      state.stopping ??= deps.orch.stop();
      state.controller.abort();
    };
    handlers.set(name, handler);
    deps.signals.on(name, handler);
  }
  return handlers;
}

function unlisten(deps: ServeDeps, handlers: Map<StopSignal, () => void>): void {
  for (const [name, handler] of handlers) deps.signals.off(name, handler);
}

async function iterate(deps: ServeDeps, state: StopState, lastRetention: number | undefined): Promise<number | undefined> {
  await guarded(deps, 'A tick failed', async () => {
    await deps.orch.tick({ poll: true });
    await deps.orch.followUp?.();
  });
  // The time limit of the stop passed during the tick, so the lock is released. A heartbeat would write it again.
  if (state.cut === true) return lastRetention;
  await guarded(deps, 'The heartbeat could not be written', () => deps.lock.heartbeat());
  // The running units and the breakers live in this process only. `railhand lead status` reads this file while the lock is held (AC-707.3).
  await guarded(deps, 'The status snapshot could not be written', () => writeStatusSnapshot(deps.workDir, deps.orch, deps.pid ?? process.pid, deps.clock));
  await guarded(deps, 'The cleanup failed', () => deps.cleanup?.() ?? Promise.resolve());
  const now = deps.clock.now().getTime();
  if (deps.retention === undefined || (lastRetention !== undefined && now - lastRetention < DAY_MS)) return lastRetention;
  await guarded(deps, 'The retention failed', deps.retention);
  return now;
}

/** The ticks until a stop signal, then the stop of the running units. */
async function tickUntilStopped(deps: ServeDeps, state: StopState): Promise<void> {
  let lastRetention: number | undefined;
  const stopped = (): boolean => state.controller.signal.aborted;
  while (!stopped()) {
    lastRetention = await iterate(deps, state, lastRetention);
    if (!stopped()) await deps.clock.sleep(deps.pollSeconds * 1000, state.controller.signal).catch(() => undefined);
  }
  await (state.stopping ?? deps.orch.stop()).catch((error: unknown) => { deps.logger.error('The stop failed', { error: errorMessage(error) }); });
}

/**
 * The loop of `serve` (FR-807). It ticks with a poll at each interval of the tracker, writes the heartbeat and cleans finished
 * stories after each tick, runs the retention once a day and wakes a tick when a file appears in `requests/`. On SIGTERM or
 * SIGINT it ends the running tick, stops the units (`killTree`), stops the web hook and the watch, and releases the lock. All of
 * this has one time limit from the signal. After the limit it releases the lock anyway and calls `onStopCut`. It returns 130
 * after SIGINT and 0 after SIGTERM.
 */
export async function runServe(deps: ServeDeps): Promise<number> {
  const state: StopState = { controller: new AbortController() };
  const handlers = listen(deps, state);
  const done = new AbortController();
  const deadline = stopDeadline(deps, state.controller.signal, done.signal);
  const inTime = (work: Promise<unknown>): Promise<boolean> => Promise.race([work.then(() => true), deadline]);
  const unwatch = await (deps.watch ?? watchRequests)(deps.workDir, () => {
    deps.orch.wake();
  }).catch((error: unknown) => {
    unlisten(deps, handlers);
    throw error;
  });
  await guarded(deps, 'The web page did not start', () => deps.web?.start() ?? Promise.resolve());
  if (!(await inTime(tickUntilStopped(deps, state)))) {
    state.cut = true;
    deps.logger.warn('The units did not stop in time, the lock is released anyway');
  }
  if (!(await inTime(guarded(deps, 'The web page did not stop', () => deps.web?.stop() ?? Promise.resolve())))) state.cut = true;
  done.abort();
  unwatch();
  unlisten(deps, handlers);
  await guarded(deps, 'The lock could not be released', () => deps.lock.release());
  if (state.cut === true) deps.onStopCut?.();
  return state.reason === 'SIGINT' ? EXIT_SIGINT : 0;
}
