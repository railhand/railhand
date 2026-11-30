import { errorMessage } from '@railhand/core-api';
import type { StoryRecord, TrackerUser } from '@railhand/core-api';
import type { ExecContext } from '../actions/context.ts';
import { pendingOutcomes, readOutcomes } from '../actions/outcomes.ts';
import { setPartState } from '../actions/part-handlers.ts';
import { notifyPeople, postMessage } from '../actions/tracker-actions.ts';
import { setState } from '../actions/record-actions.ts';
import { marker, partMarker } from '../workflow/ids.ts';
import { returnMarkerOf } from '../workflow/part-helpers.ts';
import { advisorBudgetReason } from './advisor-budget.ts';
import { buildIncident, reviewAdvice } from './advisor.ts';
import { markApplied, saveDecision } from './apply-decision.ts';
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

/** The failure for a block that has none, so the block has a failure record too (AC-706.1). */
function syntheticFailure(record: StoryRecord, action: BlockLeadAction, time: string): Failure {
  const crashLoop = action.rule === 'LEAD-RESTART-LIMIT';
  return {
    storyKey: record.key,
    unitId: `${record.key}:${action.rule}:${String(record.history.length)}`,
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
    const checked = reviewAdvice({ ...decision, action: 'block' }, failure, counters, lead.cfg, ctx.clock.now());
    return checked.decision.report.trim() === '' ? undefined : checked.decision.report;
  } catch (error) {
    ctx.options.logger?.warn('Advisor failed to write the report', { storyKey: record.key, error: errorMessage(error) });
    return undefined;
  }
}

async function pendingIdsOf(ctx: ExecContext, record: StoryRecord, partNumber: number | undefined, unitId: string | undefined): Promise<string[]> {
  const all = await readOutcomes(ctx.paths.storyDir(record.key));
  const pending = pendingOutcomes(all, record).filter((outcome) => partNumber === undefined || outcome.partNumber === partNumber);
  return [...new Set([...pending.map((outcome) => outcome.id), ...(unitId === undefined ? [] : [unitId])])];
}

async function blockPart(ctx: ExecContext, record: StoryRecord, partNumber: number, ids: string[], reason: string): Promise<void> {
  const part = record.parts.find((candidate) => candidate.number === partNumber);
  if (part === undefined || part.state === 'BLOCKED') return;
  // The part keeps the state that a part in FIXING or REBASING came from, so `resume` can restore it (W-M3).
  const nested = (part.state === 'FIXING' || part.state === 'REBASING') && part.stateBefore !== undefined ? [returnMarkerOf(record, partNumber, part.stateBefore)] : [];
  const idempotencyKey = partMarker(record.key, 'state-blocked', partNumber, record.history.length);
  await setPartState(ctx, { kind: 'set-part-state', storyKey: record.key, part: partNumber, to: 'BLOCKED', stateBefore: part.state, reason, handle: [...ids, ...nested], idempotencyKey });
}

/**
 * The text of the report (AC-705.1). The five parts are always built by the template in code. The text of the advisor is
 * only the proposed next step, so a report of the advisor can never miss a part. Secrets are masked.
 */
function reportOf(ctx: ExecContext, record: StoryRecord, action: BlockLeadAction, failure: Failure, advised: string | undefined): string {
  const { mask, place } = leadOf(ctx);
  const facts: ReportFacts = { storyKey: record.key, step: failure.step, state: failure.state, rule: action.rule, reason: mask(action.reason), parts: record.parts, mode: place.mode, tracker: place.tracker };
  if (advised !== undefined && advised.trim() !== '') facts.proposal = mask(advised.trim());
  if (action.partNumber !== undefined) facts.partNumber = action.partNumber;
  // A failure without a log (for example a refused pull request) still tells the person why: its message is the excerpt.
  facts.logExcerpt = mask(failure.logExcerpt === undefined || failure.logExcerpt === '' ? failure.message : failure.logExcerpt);
  if (record.pullRequestUrl !== undefined) facts.pullRequestUrl = record.pullRequestUrl;
  return mask(buildBlockReport(facts));
}

/** Tells the people and the tracker (AC-705.1). */
async function announce(ctx: ExecContext, record: StoryRecord, failure: Failure, report: string): Promise<void> {
  // The key comes from the unit of the saved decision, so a repeat after a kill finds the key that it saved (W-M2).
  const key = `${marker(record.key, 'blocked')}-${failureId(failure.unitId)}`;
  const owner = ownerOf(record);
  const text = { title: `${record.key} is blocked`, action: 'Read the report, then resume or cancel the story', report };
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
  const report = reportOf(ctx, record, action, failure, advised);
  await announce(ctx, record, failure, report);
  if (action.partNumber === undefined) await blockStory(ctx, record, action, ids);
  else await blockPart(ctx, record, action.partNumber, ids, action.reason);
  await updateFailureRecord(ctx.runLog(record.key), failureId(failure.unitId), 'blocked', { decision: 'block', reason: action.reason, report });
  await ctx.runLog(record.key).append({ kind: 'blocked', storyKey: record.key, rule: action.rule, reason: action.reason, ...(action.partNumber === undefined ? {} : { part: action.partNumber }) });
  await markApplied(ctx, record.key, failure.unitId);
}

async function blockStory(ctx: ExecContext, record: StoryRecord, action: BlockLeadAction, ids: string[]): Promise<void> {
  if (record.state === 'BLOCKED' || record.state === 'CANCELLED') return;
  await setState(ctx, { kind: 'set-state', storyKey: record.key, to: 'BLOCKED', stateBefore: record.state, reason: action.reason, handle: ids, idempotencyKey: marker(record.key, 'state-blocked', record.history.length) });
}
