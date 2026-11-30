import { setTimeout as delay } from 'node:timers/promises';
import type { Clock } from '@railhand/core-api';

/** A clock that only moves when a test calls `advance`. */
export interface FixedClock extends Clock {
  /** Moves the time forward and ends all pending `sleep` calls. */
  advance(ms: number): void;
  /** The number of `sleep` calls that wait now. */
  pendingSleeps(): number;
}

function reasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('The sleep was aborted', 'AbortError');
}

interface Sleeper {
  resolve(): void;
  cleanup(): void;
}

/** The start time that the fakes and `testModuleContext` use when a test gives no clock. */
export const DEFAULT_START_TIME = '2026-10-28T10:00:00Z';

/** A clock with a fixed start time (UTC ISO text). `advance(ms)` moves it and ends pending sleeps (test-strategy section 2). */
export function fixedClock(iso: string): FixedClock {
  let current = Date.parse(iso);
  if (Number.isNaN(current)) throw new RangeError(`fixedClock needs an ISO time, got "${iso}"`);
  const sleepers = new Set<Sleeper>();
  return {
    now: () => new Date(current),
    sleep(ms, signal) {
      if (signal?.aborted === true) return Promise.reject(reasonOf(signal));
      if (ms <= 0) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          sleepers.delete(sleeper);
          reject(signal === undefined ? new Error('aborted') : reasonOf(signal));
        };
        const sleeper: Sleeper = {
          resolve,
          cleanup: () => signal?.removeEventListener('abort', onAbort),
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        sleepers.add(sleeper);
      });
    },
    advance(ms) {
      current += ms;
      for (const sleeper of [...sleepers]) {
        sleepers.delete(sleeper);
        sleeper.cleanup();
        sleeper.resolve();
      }
    },
    pendingSleeps: () => sleepers.size,
  };
}

/** The real clock. */
export const systemClock: Clock = {
  now: () => new Date(),
  async sleep(ms, signal) {
    await delay(ms, undefined, signal === undefined ? undefined : { signal });
  },
};
