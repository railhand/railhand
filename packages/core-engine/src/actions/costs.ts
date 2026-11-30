import type { ExecContext } from './context.ts';

/**
 * Moves the cost of the agent runs of a story that the cost ledger holds to the record (AC-703.5). It is called after each action
 * of the story, so the cost of a knowledge step, of the gate reviews and of an advisor run counts for `limits.maxStoryCostUsd`
 * also when the action failed (the money is spent). A story that has no record yet keeps its cost in the ledger.
 */
export async function settleCosts(ctx: ExecContext, storyKey: string): Promise<void> {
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
