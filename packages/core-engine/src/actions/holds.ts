import { waitMs } from '../lead/failures.ts';
import type { Failure } from '../lead/types.ts';

/**
 * Waits in memory for failed actions that the Team Lead does not decide on: the actions of a blocked, cancelled or done story, and
 * all actions while the kill switch is on. Each failure wakes the next tick at once, so without a wait the same action would run again
 * and again. A restart of the process forgets the waits.
 */
export class UndecidedHolds {
  readonly #holds = new Map<string, { until: number; tries: number }>();

  /** Makes the action wait. Each failure in a row makes the wait longer, up to 5 minutes. */
  add(action: string, failure: Failure, now: Date, maxWaitMinutes: number): void {
    const tries = this.#holds.get(action)?.tries ?? 0;
    this.#holds.set(action, { until: now.getTime() + waitMs(failure, tries, { maxWaitMinutes }), tries: tries + 1 });
  }

  /** The time until which the action waits, or `undefined` when it may run. */
  until(action: string, now: Date): string | undefined {
    const until = this.#holds.get(action)?.until ?? 0;
    return until > now.getTime() ? new Date(until).toISOString() : undefined;
  }

  clear(action: string): void {
    this.#holds.delete(action);
  }
}
