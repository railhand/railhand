import { errorMessage } from '@railhand/core-api';
import type { StoryRecord, TrackerUser } from '@railhand/core-api';
import type { ExecContext } from '../actions/context.ts';
import { readOutcomes } from '../actions/outcomes.ts';
import { setPartState } from '../actions/part-handlers.ts';
import { notifyPeople, postMessage } from '../actions/tracker-actions.ts';
import { setState } from '../actions/record-actions.ts';
import type { GateReport } from '../engine/services.ts';
import { blockAction, changedOutsidePlan } from '../workflow/gate-problems.ts';
import { marker, partMarker } from '../workflow/ids.ts';
import { outsidePlanMarker, resumeEpoch, returnMarkerOf } from '../workflow/part-helpers.ts';
import { advisorBudgetReason } from './advisor-budget.ts';
import { buildIncident, reviewAdvice } from './advisor.ts';
import { markApplied, pendingIdsOf, saveDecision } from './apply-decision.ts';
import { countersFor } from './failures.ts';
import { failureId, updateFailureRecord } from './records.ts';
import { buildBlockReport } from './report.ts';
import type { ReportFacts } from './report.ts';
import { adviseTracked, leadOf } from './runtime.ts';
import { leadStoryOf } from './snapshot.ts';
import type { BlockLeadAction, Failure } from './types.ts';

function ownerOf(record: StoryRecord): TrackerUser {
  return { id: record.owner, name: record.owner };
}

/**
 * The failure for a block that has none, so the block has a failure record too (AC-706.1). A block of a part does not change the
 * history of the story, so the ID has the part and the number of its resumes. Else a second block would be taken for the first one.
 */
function syntheticFailure(record: StoryRecord, action: BlockLeadAction, time: string): Failure {
  const crashLoop = action.rule === 'LEAD-RESTART-LIMIT';
  const part = action.partNumber === undefined ? '' : `:part-${String(action.partNumber)}-${String(resumeEpoch(record, action.partNumber))}`;
  return {
    storyKey: record.key,
    unitId: `${record.key}:${action.rule}${part}:${String(record.history.length)}`,
    step: action.rule,
    state: record.state,
    kind: 'permanent',
    message: action.reason,
    outcome: crashLoop ? 'crashed' : 'limit',
    time,
    ...(action.partNumber === undefined ? {} : { partNumber: action.partNumber }),
  };
}

/** Asks the advisor for the report only (AC-702.3). A failed advisor gives `undefined`, and the template is used. */
async function advisorReport(ctx: ExecContext, record: StoryRecord, failure: Failure): Promise<string | undefined> {
  const lead = leadOf(ctx);
  if (lead.cfg.advisor === 'none' || record.counters.adviceCalls >= lead.cfg.maxAdviceCalls) return undefined;
  // Over the story budget: the template writes the report and the advisor does not run (AC-703.5).
  if ((await advisorBudgetReason(ctx, record.key)) !== undefined) return undefined;
  const after = await ctx.update(record.key, (current) => {
    current.counters.adviceCalls += 1;
  });
  const counters = { ...countersFor(leadStoryOf(after, { outcomes: [], pending: [] }), failure), fixRounds: lead.cfg.maxFixRounds };
  const incident = buildIncident(failure, { counters, story: after, cfg: lead.cfg, mask: (text) => lead.mask(text) });
  try {
    const decision = await adviseTracked(ctx, record.key, { ...incident, allowedActions: ['block'] });
    // A stopped run gives no text, so the template writes the report.
    if (decision === undefined) return undefined;
    const checked = reviewAdvice({ ...decision, action: 'block' }, failure, counters, lead.cfg, ctx.clock.now());
    return checked.decision.report.trim() === '' ? undefined : checked.decision.report;
  } catch (error) {
    ctx.options.logger?.warn('Advisor failed to write the report', { storyKey: record.key, error: errorMessage(error) });
    return undefined;
  }
}

/** The results of the last gate run of the part. The report names the gates that did not pass (AC-408.10). */
async function lastGatesOf(ctx: ExecContext, storyKey: string, partNumber: number | undefined): Promise<GateReport[]> {
  if (partNumber === undefined) return [];
  const runs = (await readOutcomes(ctx.paths.storyDir(storyKey))).flatMap((outcome) => (outcome.step === 'gates' && outcome.ok && outcome.partNumber === partNumber ? [outcome.results] : []));
  return runs.at(-1) ?? [];
}

async function blockPart(ctx: ExecContext, record: StoryRecord, partNumber: number, ids: string[], reason: string): Promise<void> {
  const part = record.parts.find((candidate) => candidate.number === partNumber);
  if (part === undefined || part.state === 'BLOCKED') return;
  // The part keeps the state that a part in FIXING or REBASING came from, so `resume` can restore it (AC-318.2).
  const nested = (part.state === 'FIXING' || part.state === 'REBASING') && part.stateBefore !== undefined ? [returnMarkerOf(record, partNumber, part.stateBefore)] : [];
  const idempotencyKey = partMarker(record.key, 'state-blocked', partNumber, record.history.length);
  await setPartState(ctx, { kind: 'set-part-state', storyKey: record.key, part: partNumber, to: 'BLOCKED', stateBefore: part.state, reason, handle: [...ids, ...nested], idempotencyKey });
}

/**
 * The text of the report (AC-705.1). The five parts are always built by the template in code. The text of the advisor is
 * only the proposed next step, so a report of the advisor can never miss a part. Secrets are masked.
 */
function reportOf(ctx: ExecContext, record: StoryRecord, action: BlockLeadAction, failure: Failure, advised: string | undefined, gates: readonly GateReport[]): string {
  const { mask, place } = leadOf(ctx);
  const facts: ReportFacts = { storyKey: record.key, step: failure.step, state: failure.state, rule: action.rule, reason: mask(action.reason), gates, parts: record.parts, mode: place.mode, tracker: place.tracker };
  if (advised !== undefined && advised.trim() !== '') facts.proposal = mask(advised.trim());
  if (action.partNumber !== undefined) facts.partNumber = action.partNumber;
  // A failure without a log (for example a refused pull request) still tells the person why: its message is the excerpt.
  facts.logExcerpt = mask(failure.logExcerpt === undefined || failure.logExcerpt === '' ? failure.message : failure.logExcerpt);
  if (record.pullRequestUrl !== undefined) facts.pullRequestUrl = record.pullRequestUrl;
  return mask(buildBlockReport(facts));
}

/** Tells the people and the tracker (AC-705.1). */
async function announce(ctx: ExecContext, record: StoryRecord, failure: Failure, report: string, block: { action: string; partNumber: number | undefined }): Promise<void> {
  // The key comes from the unit of the saved decision, so a repeat after a kill finds the key that it saved.
  const key = `${marker(record.key, 'blocked')}-${failureId(failure.unitId)}`;
  const owner = ownerOf(record);
  const part = block.partNumber === undefined ? {} : { part: block.partNumber };
  const text = { ...part, title: `${record.key} is blocked`, action: block.action, report };
  await notifyPeople(ctx, { kind: 'notify', storyKey: record.key, idempotencyKey: key, notification: { kind: 'blocked', storyKey: record.key, ...text, whereRef: 'story', recipients: [owner] } });
  await postMessage(ctx, { kind: 'post-message', storyKey: record.key, idempotencyKey: `${key}:message`, message: { marker: key, body: report, mentions: [owner] } });
}

/**
 * Blocks a story or a part (FR-705). The decision is saved first. Then the report is written (by the advisor only for a rule
 * that asks for it, else from the template), the people are notified, the tracker gets the report, and the state becomes `BLOCKED`.
 * A failure of one part blocks only that part (AC-702.6).
 */
export async function applyBlock(ctx: ExecContext, action: BlockLeadAction): Promise<void> {
  const first = await ctx.load(action.storyKey);
  const failure = action.failure ?? syntheticFailure(first, action, ctx.clock.now().toISOString());
  const what = action.failure === undefined ? (action.rule === 'LEAD-RESTART-LIMIT' ? 'crash loop' : 'limit') : undefined;
  await saveDecision(ctx, action.storyKey, failure, { rule: action.rule, action: 'block', reason: action.reason }, action.inputs, what);
  const record = await ctx.load(action.storyKey);
  const advised = action.report ?? (action.reportBy === 'advisor' ? await advisorReport(ctx, record, failure) : undefined);
  const ids = await pendingIdsOf(ctx, record, action.partNumber, action.failure?.unitId);
  const gates = await lastGatesOf(ctx, record.key, action.partNumber);
  const report = reportOf(ctx, record, action, failure, advised, gates);
  await announce(ctx, record, failure, report, { action: blockAction(gates), partNumber: action.partNumber });
  if (action.partNumber === undefined) await blockStory(ctx, record, action, ids);
  else await blockPart(ctx, record, action.partNumber, [...ids, ...(changedOutsidePlan(gates) ? [outsidePlanMarker(record.key, action.partNumber)] : [])], action.reason);
  await updateFailureRecord(ctx.runLog(record.key), failureId(failure.unitId), 'blocked', { decision: 'block', reason: action.reason, report });
  await ctx.runLog(record.key).append({ kind: 'blocked', storyKey: record.key, rule: action.rule, reason: action.reason, ...(action.partNumber === undefined ? {} : { part: action.partNumber }) });
  if (action.rule === 'LEAD-RESTART-LIMIT') await forgetRestarts(ctx, record.key, action.inputs.unit);
  await markApplied(ctx, record.key, failure.unitId);
}

/** Starts the restart count of the blocked unit again. Else each `resume` would block at once, while the process still knows the unit. */
async function forgetRestarts(ctx: ExecContext, storyKey: string, unit: unknown): Promise<void> {
  if (typeof unit !== 'string') return;
  await ctx.update(storyKey, (record) => {
    Reflect.deleteProperty(record.counters.restarts, unit);
  });
}

async function blockStory(ctx: ExecContext, record: StoryRecord, action: BlockLeadAction, ids: string[]): Promise<void> {
  if (record.state === 'BLOCKED' || record.state === 'CANCELLED') return;
  await setState(ctx, { kind: 'set-state', storyKey: record.key, to: 'BLOCKED', stateBefore: record.state, reason: action.reason, handle: ids, idempotencyKey: marker(record.key, 'state-blocked', record.history.length) });
}
