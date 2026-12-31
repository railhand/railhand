import type { ExecContext } from '../actions/context.ts';
import { applyNote } from './apply-misc.ts';
import { budgetCheck, budgetMarker } from './health.ts';
import { leadOf } from './runtime.ts';

/**
 * The cost check before an advisor run (AC-703.5). The advisor is an agent run, so it follows the same rule as a unit: the story cost
 * plus the cost limit of one run must stay under `limits.maxStoryCostUsd`. The result is the reason when the budget is over, else `undefined`.
 * Without the `costReport` capability the check is `NOT_VERIFIED`, and this is written once for the story (D-12).
 * An advisor that is not an agent run (`none` or a module) costs nothing here, and so does the advisor of a local role (AC-608.11).
 */
export async function advisorBudgetReason(ctx: ExecContext, storyKey: string): Promise<string | undefined> {
  const lead = leadOf(ctx);
  if (lead.cfg.advisor !== 'agent') return undefined;
  const record = await ctx.load(storyKey);
  const check = budgetCheck({ costUsd: record.costUsd ?? 0 }, { agent: true, local: lead.cfg.advisorLocal === true }, lead.cfg);
  if (check.status === 'over') return `budget: ${check.reason}`;
  const marker = budgetMarker(storyKey);
  if (check.status === 'not-verified' && !record.handled.commentIds.includes(marker)) {
    await applyNote(ctx, { type: 'note', storyKey, marker, event: 'budget-not-verified', details: { reason: 'The agent module has no costReport, so the story cost limit is NOT_VERIFIED.' } });
  }
  return undefined;
}
