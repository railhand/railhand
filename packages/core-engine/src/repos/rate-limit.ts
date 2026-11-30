import type { Clock } from '@railhand/core-api';

/** The most code search calls for one code host in one minute (AC-808.5). */
export const SEARCHES_PER_MINUTE = 10;
const WINDOW_MS = 60_000;

/**
 * A sliding window limit for the code search calls of one code host. `acquire` returns at once while the
 * window has room, else it waits with the injected clock until the oldest call leaves the window.
 */
export class SearchLimiter {
  readonly #clock: Clock;
  readonly #limit: number;
  readonly #times: number[] = [];

  constructor(clock: Clock, limit: number = SEARCHES_PER_MINUTE) {
    this.#clock = clock;
    this.#limit = limit;
  }

  /** Waits until one more call is allowed and counts it. */
  async acquire(): Promise<void> {
    for (;;) {
      const now = this.#clock.now().getTime();
      while (this.#times.length > 0 && now - (this.#times[0] ?? now) >= WINDOW_MS) this.#times.shift();
      if (this.#times.length < this.#limit) {
        this.#times.push(now);
        return;
      }
      await this.#clock.sleep(WINDOW_MS - (now - (this.#times[0] ?? now)));
    }
  }
}
