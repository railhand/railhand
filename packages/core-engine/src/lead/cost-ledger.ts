import type { UnitInput, UnitResult } from '../runs/types.ts';

/** The minimal unit service that the cost tracking wraps. `UnitService` fits it. */
export interface CostTrackedUnits {
  run(unit: UnitInput): Promise<UnitResult>;
}

/**
 * The cost of agent runs that no workflow unit action owns: the runs of the knowledge step, of the gate reviews and of the advisor.
 * A run adds its cost here, and the executor moves the sum to `StoryRecord.costUsd` when the action of the story ends (AC-703.5, `limits.maxStoryCostUsd`).
 * The cost of a workflow unit (`run-unit`) is added by that action itself, so it is not counted here.
 */
export class CostLedger {
  readonly #open = new Map<string, number>();

  /** Adds the cost of one run to a story. */
  add(storyKey: string, usd: number): void {
    if (Number.isFinite(usd) && usd > 0) this.#open.set(storyKey, (this.#open.get(storyKey) ?? 0) + usd);
  }

  /** The cost that was not saved yet, and clears it. */
  take(storyKey: string): number {
    const usd = this.#open.get(storyKey) ?? 0;
    this.#open.delete(storyKey);
    return usd;
  }

  /** Gives back a sum that could not be saved. */
  restore(storyKey: string, usd: number): void {
    this.add(storyKey, usd);
  }
}

/**
 * Wraps a unit service so that every run (also a failed one, also the repair run that the runner adds to `costUsd`) adds its
 * cost to the ledger of its story.
 */
export function trackCost(base: CostTrackedUnits, ledger: CostLedger): CostTrackedUnits {
  return {
    async run(unit: UnitInput): Promise<UnitResult> {
      const result = await base.run(unit);
      ledger.add(unit.storyKey, result.costUsd);
      return result;
    },
  };
}
