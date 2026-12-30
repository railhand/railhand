import { errorMessage } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import type { ExecContext } from './context.ts';

/** A change of the record that waits for a save that worked. */
export type RecordChange = (record: StoryRecord) => void;

/**
 * Saves a change of the record that goes with a saved outcome, for example the cost and the round counter of a unit. When the save
 * fails, the change waits and `settleCosts` tries it again. So the good outcome stays, and nothing is counted twice.
 */
export async function bookUnit(ctx: ExecContext, storyKey: string, change: RecordChange): Promise<void> {
  try {
    await ctx.update(storyKey, change);
  } catch (error) {
    ctx.unbooked.set(storyKey, [...(ctx.unbooked.get(storyKey) ?? []), change]);
    ctx.options.logger?.warn('The cost and the counters of a unit could not be saved, they are saved later', { storyKey, error: errorMessage(error) });
  }
}

/** Saves the changes of `bookUnit` that wait. A save that fails again keeps them. */
async function bookWaiting(ctx: ExecContext, storyKey: string): Promise<void> {
  const waiting = ctx.unbooked.get(storyKey);
  if (waiting === undefined) return;
  try {
    await ctx.update(storyKey, (record) => {
      for (const change of waiting) change(record);
    });
    ctx.unbooked.delete(storyKey);
  } catch {
    // The next action of the story tries again.
  }
}

/**
 * Moves the cost of the agent runs of a story that the cost ledger holds to the record (AC-703.5). It is called after each action
 * of the story, so the cost of a knowledge step, of the gate reviews and of an advisor run counts for `limits.maxStoryCostUsd`
 * also when the action failed (the money is spent). A story that has no record yet keeps its cost in the ledger.
 */
export async function settleCosts(ctx: ExecContext, storyKey: string): Promise<void> {
  await bookWaiting(ctx, storyKey);
  const ledger = ctx.options.costs;
  const usd = ledger?.take(storyKey) ?? 0;
  if (ledger === undefined || usd <= 0) return;
  try {
    await ctx.update(storyKey, (record) => {
      record.costUsd = (record.costUsd ?? 0) + usd;
    });
    await ctx.runLog(storyKey).append({ kind: 'cost', storyKey, usd });
  } catch {
    ledger.restore(storyKey, usd);
  }
}
