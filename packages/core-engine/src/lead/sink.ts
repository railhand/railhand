import type { FailureSink } from '../engine/services.ts';
import type { Failure } from './types.ts';

/**
 * Keeps the failures that the executor reports until the next Team Lead tick (T-06 `FailureSink`).
 * `report` never throws. A failed outcome is also a file, so a restart does not lose it.
 * A failure that has no outcome (for example a failed action) is only kept here, and the next tick of `decide` makes it again.
 */
export class LeadFailureSink implements FailureSink {
  readonly #failures: Failure[] = [];
  readonly #onFailure: (() => void) | undefined;

  /** `onFailure` wakes the tick, so a failure is handled at once. */
  constructor(onFailure?: () => void) {
    this.#onFailure = onFailure;
  }

  report(failure: Failure): void {
    if (!this.#failures.some((known) => known.unitId === failure.unitId)) this.#failures.push(failure);
    try {
      this.#onFailure?.();
    } catch {
      // The wake up is a help only. A failing hook must not fail the executor.
    }
  }

  /** The failures that wait for a decision. They stay until `drain` removes them. */
  pending(): readonly Failure[] {
    return [...this.#failures];
  }

  /** Gives all failures and clears the list. The tick calls it once. */
  drain(): Failure[] {
    return this.#failures.splice(0);
  }
}
