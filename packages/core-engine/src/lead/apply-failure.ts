import { assertNever, errorMessage } from '@railhand/core-api';
import type { LeadDecision } from '@railhand/core-api';
import type { ExecContext } from '../actions/context.ts';
import { setPartState } from '../actions/part-handlers.ts';
import { partMarker } from '../workflow/ids.ts';
import { advisorBudgetReason } from './advisor-budget.ts';
import { buildIncident, reviewAdvice } from './advisor.ts';
import { applyBlock } from './apply-block.ts';
import { consumeFailure, markApplied, pendingIdsOf, saveDecision } from './apply-decision.ts';
import { countersFor } from './failures.ts';
import { failureId, updateFailureRecord } from './records.ts';
import { adviseTracked, leadOf } from './runtime.ts';
import { leadStoryOf } from './snapshot.ts';
import type { AskLeadAction, Failure, LeadChoice, ReleaseLeadAction, ResolveLeadAction } from './types.ts';

/**
 * Sends the part back to `PLANNING` after a `replan` (AC-704.3). All pending outcomes of the part are used, because they belong to the
 * old plan. The same save uses the failed unit, so a second run after a kill does not count one more replan.
 */
async function replan(ctx: ExecContext, storyKey: string, failure: Failure): Promise<void> {
  const number = failure.partNumber;
  if (number === undefined) return;
  const record = await ctx.load(storyKey);
  const part = record.parts.find((candidate) => candidate.number === number);
  if (part !== undefined && !record.handled.commentIds.includes(failure.unitId)) {
    const patch = { counters: { replans: part.counters.replans + 1 } };
    const handle = await pendingIdsOf(ctx, record, number, failure.unitId);
    await setPartState(ctx, { kind: 'set-part-state', storyKey, part: number, to: 'PLANNING', reason: 'The Team Lead chose to replan', patch, handle, idempotencyKey: partMarker(storyKey, 'state-replan', number, part.counters.replans + 1) });
  }
  await consumeFailure(ctx, storyKey, failure);
}

async function applyChoice(ctx: ExecContext, storyKey: string, failure: Failure, choice: LeadChoice): Promise<void> {
  switch (choice.action) {
    case 'wait': {
      const time = choice.waitUntil ?? ctx.clock.now().toISOString();
      await ctx.update(storyKey, (record) => {
        record.due = [...record.due.filter((entry) => entry.unit !== failure.unitId), { unit: failure.unitId, time }];
      });
      break;
    }
    case 'replan':
      await replan(ctx, storyKey, failure);
      break;
    case 'block':
      await applyBlock(ctx, { type: 'block', storyKey, rule: choice.rule, reason: choice.reason, reportBy: 'template', failure, inputs: {}, ...(choice.report === undefined ? {} : { report: choice.report }), ...(failure.partNumber === undefined ? {} : { partNumber: failure.partNumber }) });
      return;
    case 'retry':
    case 'retry-with-hint':
      await consumeFailure(ctx, storyKey, failure);
      break;
    default:
      return assertNever(choice.action);
  }
  await markApplied(ctx, storyKey, failure.unitId);
}

/** Saves the choice for a failure and runs it (AC-704.7). A choice that is saved already is only run. */
export async function applyResolve(ctx: ExecContext, action: ResolveLeadAction): Promise<void> {
  if (!action.saved) await saveDecision(ctx, action.storyKey, action.failure, action.choice, action.inputs);
  await applyChoice(ctx, action.storyKey, action.failure, action.choice);
}

/** The wait of a failure is over. The failed outcome is used and the unit starts again with the next round. */
export async function applyRelease(ctx: ExecContext, action: ReleaseLeadAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  const decision = record.decisions.find((entry) => entry.unit === action.failure.unitId);
  await consumeFailure(ctx, action.storyKey, action.failure);
  await updateFailureRecord(ctx.runLog(action.storyKey), failureId(action.failure.unitId), 'retrying', { reason: 'The wait is over, the unit starts again.' });
  await ctx.runLog(action.storyKey).append({ kind: 'lead-decision', storyKey: action.storyKey, unit: action.failure.unitId, rule: decision?.rule ?? 'LEAD-TRANSIENT', action: 'retry', reason: 'The wait is over.' });
}

/** The choice after the advisor, or `undefined` when its run was stopped and nothing was decided. */
async function askAdvisor(ctx: ExecContext, action: AskLeadAction): Promise<LeadChoice | undefined> {
  const lead = leadOf(ctx);
  const over = await advisorBudgetReason(ctx, action.storyKey);
  if (over !== undefined) return { rule: 'LEAD-BUDGET', action: 'block', reason: over };
  // All failures of one tick were checked against the same count, so the limit is checked again before each call (AC-704.6).
  const call = { left: false };
  const after = await ctx.update(action.storyKey, (record) => {
    call.left = record.counters.adviceCalls < lead.cfg.maxAdviceCalls;
    if (call.left) record.counters.adviceCalls += 1;
  });
  if (!call.left) return { rule: 'LEAD-ADVICE-LIMIT', action: 'block', reason: `The advisor was asked ${String(after.counters.adviceCalls)} times for this story. Limit: ${String(lead.cfg.maxAdviceCalls)}.` };
  const counters = { ...countersFor(leadStoryOf(after, { outcomes: [], pending: [] }), action.failure), adviceCalls: after.counters.adviceCalls };
  const incident = buildIncident(action.failure, { counters, story: after, cfg: lead.cfg, mask: (text) => lead.mask(text) });
  let decision: LeadDecision | undefined;
  try {
    decision = await adviseTracked(ctx, action.storyKey, incident);
  } catch (error) {
    const reason = `The advisor failed or gave no valid answer: ${errorMessage(error)}`;
    return { rule: 'LEAD-ADVISOR-FAILED', action: 'block', reason };
  }
  if (decision === undefined) {
    await ctx.update(action.storyKey, (record) => {
      record.counters.adviceCalls -= 1;
    });
    return undefined;
  }
  const reviewed = reviewAdvice(decision, action.failure, counters, lead.cfg, ctx.clock.now());
  const { decision: checked } = reviewed;
  return {
    rule: reviewed.rule,
    action: checked.action,
    reason: checked.reason,
    report: checked.report,
    ...(checked.hint === undefined ? {} : { hint: checked.hint }),
    ...(checked.waitUntil === undefined ? {} : { waitUntil: checked.waitUntil }),
  };
}

/** Asks the advisor, checks the advice with code, saves the result and runs it (FR-704). */
export async function applyAsk(ctx: ExecContext, action: AskLeadAction): Promise<void> {
  const choice = await askAdvisor(ctx, action);
  // The next tick has the failure again and asks again.
  if (choice === undefined) return;
  // The advisor gives the rule `ai`, so the rule that asked, for example `LEAD-STALL`, stays in the inputs (AC-701.3).
  await applyResolve(ctx, { type: 'resolve', storyKey: action.storyKey, failure: action.failure, choice, saved: false, inputs: { ...action.inputs, askRule: action.rule } });
}
