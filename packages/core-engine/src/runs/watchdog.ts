import type { Clock } from '@railhand/core-api';

/** Why the watchdog stopped a run. */
export type TripReason = 'stalled' | 'timeout';

/** The watchdog of one run. */
export interface Watchdog {
  /** Tells that the agent wrote an output line. */
  touch(): void;
  /** Tells that a tool of the agent started or ended. While one runs, the stall time does not count. */
  toolRunning(running: boolean): void;
  /** Ends the watchdog. Call it when the run is over. */
  stop(): void;
  /** The reason when the watchdog stopped the run. */
  tripped(): TripReason | undefined;
}

/** Options of `startWatchdog`. */
export interface WatchdogOptions {
  clock: Clock;
  /** No output line for this long means `stalled` (AC-602.1). */
  stallMs: number;
  /** The run may take this long at most. */
  timeoutMs: number;
  /** Called once when a limit is reached. The caller aborts the run here. */
  onTrip(reason: TripReason): void;
}

/**
 * Watches one run with the injected clock (D-21). It ends the run by `onTrip` when no output line arrives for
 * `stallMs` while no tool of the agent runs, or when the run is longer than `timeoutMs`. The sleep time is the shortest time to the next limit.
 */
export function startWatchdog(options: WatchdogOptions): Watchdog {
  const { clock } = options;
  const started = clock.now().getTime();
  let last = started;
  let toolRuns = false;
  let reason: TripReason | undefined;
  const end = new AbortController();
  const trip = (why: TripReason): void => {
    reason = why;
    end.abort();
    options.onTrip(why);
  };
  const loop = async (): Promise<void> => {
    while (!end.signal.aborted) {
      const now = clock.now().getTime();
      if (toolRuns) last = now;
      const untilTimeout = options.timeoutMs - (now - started);
      const untilStall = options.stallMs - (now - last);
      if (untilTimeout <= 0 || untilStall <= 0) {
        trip(untilTimeout <= 0 ? 'timeout' : 'stalled');
        return;
      }
      await clock.sleep(Math.min(untilTimeout, untilStall), end.signal);
    }
  };
  loop().catch(() => undefined);
  return {
    touch: () => {
      last = clock.now().getTime();
    },
    toolRunning: (running) => {
      toolRuns = running;
      last = clock.now().getTime();
    },
    stop: () => {
      end.abort();
    },
    tripped: () => reason,
  };
}
