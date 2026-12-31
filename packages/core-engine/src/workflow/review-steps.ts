import { FindingSchema, RequirementsReviewSchema } from '@railhand/core-api';
import type { Finding } from '@railhand/core-api';
import { notRunFinding } from '../runs/review-checks.ts';
import type { PlannedReview } from '../runs/review-checks.ts';
import type { Action } from './actions.ts';
import { isHandled, marker, reviewAnalyzedMarker } from './ids.ts';
import { knowledgeStep } from './knowledge-step.ts';
import { mayResume, REVIEW_AGAIN } from './status-sync.ts';
import { notify, pendingIds, renderCounts, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';
import type { Outcome, ReviewGatesDone, ReviewPostedDone } from './types.ts';

const READ = 'review-read';
const GATES = 'review-gates';
const ANALYZE = 'analyze-requirements';
const POSTED = 'review-posted';
/** The sentence that says no issue was linked (AC-320.2). The review body of the code host uses the same words. */
const NO_ISSUE_NOTE = 'No linked issue was found, so the review used the text of the pull request and of the review request.';
/** The sentence that says the diff was too large and was cut. The review body and the tracker message both use it. */
export const DIFF_CUT_NOTE = 'The diff is large, so only the first part of it was reviewed.';

/** The newest outcome of the story itself with a prompt ID. A part never has a review outcome. */
function newest(ctx: StepContext, promptId: string): Outcome | undefined {
  return ctx.obs.outcomes.filter((outcome) => outcome.partNumber === undefined && outcome.promptId === promptId).at(-1);
}

/** True when the read of the pull request found no issue of the tracker (AC-320.2). */
function noIssueOf(ctx: StepContext): boolean {
  const read = newest(ctx, READ);
  return read?.step === 'review-read' && read.noIssue;
}

function nextRound(ctx: StepContext, promptId: string): number {
  return (ctx.obs.rounds[promptId] ?? 0) + 1;
}

function findingsOf(result: unknown): Finding[] {
  const list = (result as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(list)) return [];
  return (list as unknown[]).flatMap((entry) => {
    const parsed = FindingSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The message after a review (AC-320.7): the count of each severity and the link, or "No problems found". */
function doneText(posted: ReviewPostedDone, noIssue: boolean): string {
  const notes = [posted.diffCut === true ? DIFF_CUT_NOTE : '', noIssue ? NO_ISSUE_NOTE : ''].filter((note) => note !== '');
  return [doneCore(posted), ...notes].join(' ');
}

function doneCore(posted: ReviewPostedDone): string {
  const total = Object.values(posted.counts).reduce((sum, count) => sum + count, 0);
  const earlier = posted.skippedPosted > 0 ? ` ${String(posted.skippedPosted)} earlier findings are already on the pull request.` : '';
  if (total === 0 || posted.url === undefined) return `${posted.skippedPosted > 0 ? 'No new problems found.' : 'No problems found.'}${earlier}`;
  return `Review done: ${renderCounts(posted.counts)}.${earlier} Review: ${posted.url}`;
}

/** Posts the message, tells the owner and sets `REVIEWED`. All outcomes of the review are used (AC-320.7). The place of the notice is the review link, else the pull request. */
function finish(ctx: StepContext, text: string, reason: string, reviewUrl?: string): Action[] {
  const { record } = ctx;
  const id = marker(record.key, 'review-done', record.history.length);
  const url = reviewUrl ?? record.pullRequestUrl;
  const place = url === undefined ? { whereRef: 'story' as const } : { where: url };
  const notice = { title: `Review of ${record.key} is done`, action: 'Read the review on the pull request', report: text, ownerOnly: true, ...place };
  return [
    { kind: 'post-message', storyKey: record.key, message: { marker: id, body: text }, idempotencyKey: id },
    notify(ctx, 'story-ready', `${id}:notify`, notice),
    setState(ctx, 'REVIEWED', reason, { handle: pendingIds(ctx.obs) }),
  ];
}

/** The planned review runs that have no result yet. A failed core run waits for the Team Lead. A failed plugin check is skipped (AC-607.2). */
function nextReview(ctx: StepContext, gates: ReviewGatesDone): { action?: Action; waiting: boolean } {
  for (const planned of gates.planned) {
    const done = newest(ctx, planned.promptId);
    if (done?.step === 'unit' && done.ok) continue;
    if (done?.ok === false && planned.origin === 'plugin') continue;
    if (done !== undefined) return { waiting: true };
    const action: Action = { kind: 'run-unit', storyKey: ctx.record.key, promptId: planned.promptId, round: nextRound(ctx, planned.promptId), variables: { reviewTarget: 'pull-request' }, ref: planned.id };
    return { action, waiting: false };
  }
  return { waiting: false };
}

/** The findings of one planned run. A plugin check that failed gives the finding `REVIEW-CHECK-NOT-RUN` (AC-607.2). */
function runFindings(planned: PlannedReview, done: Outcome | undefined): Finding[] {
  if (done?.step === 'unit' && done.ok) return findingsOf(done.result);
  return done?.ok === false && planned.origin === 'plugin' ? [notRunFinding(planned.id, done.failure.message)] : [];
}

function allFindings(ctx: StepContext, gates: ReviewGatesDone): Finding[] {
  const fromGates = gates.results.flatMap((report) => report.findings);
  return [...fromGates, ...gates.planned.flatMap((planned) => runFindings(planned, newest(ctx, planned.promptId)))];
}

/**
 * The analysis of a review request (AC-320.3): the same unit as for a story, with no question round and no Gate 0.
 * Its result is only written to `requirements.md` for the review runs. A failed run waits for the Team Lead.
 */
function analysisStep(ctx: StepContext): { ready: boolean; actions: Action[] } {
  if (isHandled(ctx.record, reviewAnalyzedMarker(ctx.record.key))) return { ready: true, actions: [] };
  const done = newest(ctx, ANALYZE);
  if (done === undefined) return { ready: false, actions: [{ kind: 'run-unit', storyKey: ctx.record.key, promptId: ANALYZE, round: nextRound(ctx, ANALYZE) }] };
  if (done.step !== 'unit' || !done.ok) return { ready: false, actions: [] };
  const parsed = RequirementsReviewSchema.safeParse(done.result);
  if (parsed.success) return { ready: true, actions: [{ kind: 'write-requirements', storyKey: ctx.record.key, review: parsed.data }] };
  return { ready: true, actions: [{ kind: 'log', storyKey: ctx.record.key, event: 'invalid-result', details: { unit: done.id, issues: parsed.error.issues.length } }] };
}

/** The steps after the pull request was read: knowledge, analysis, diff checks, the review runs, the posted review. */
function afterRead(ctx: StepContext): Action[] {
  const knowledge = knowledgeStep(ctx, true);
  if (!knowledge.ready) return knowledge.actions;
  const analysis = analysisStep(ctx);
  if (!analysis.ready) return [...knowledge.actions, ...analysis.actions];
  const gates = newest(ctx, GATES);
  if (gates === undefined) return [...knowledge.actions, ...analysis.actions, { kind: 'review-gates', storyKey: ctx.record.key, round: nextRound(ctx, GATES) }];
  if (gates.step !== 'review-gates') return knowledge.actions;
  const next = nextReview(ctx, gates);
  if (next.waiting) return knowledge.actions;
  if (next.action !== undefined) return [...knowledge.actions, next.action];
  const posted = newest(ctx, POSTED);
  if (posted?.step === 'review-posted') return finish(ctx, doneText(posted, noIssueOf(ctx)), 'review done', posted.url);
  const round = nextRound(ctx, POSTED);
  const { minSeverity, maxComments } = ctx.cfg.review;
  return [...knowledge.actions, { kind: 'create-review', storyKey: ctx.record.key, round, findings: allFindings(ctx, gates), minSeverity, maxComments, idempotencyKey: marker(ctx.record.key, 'review', round) }];
}

/** The rule of `REVIEWING` (FR-320). The steps follow the outcomes, so a restart continues where the review stopped. */
function decideReviewing(ctx: StepContext): Action[] {
  const read = newest(ctx, READ);
  if (read === undefined) return [{ kind: 'review-read', storyKey: ctx.record.key, round: nextRound(ctx, READ) }];
  const stopped = read.step === 'review-read' ? read.stopped : undefined;
  if (stopped !== undefined) return finish(ctx, stopped, 'the pull request is closed or merged');
  return afterRead(ctx);
}

/** `REVIEWED` waits. The signal `resume` reviews again: the story goes to `ANALYZING` (workflow section 2). */
function decideReviewed(ctx: StepContext): Action[] {
  return mayResume(ctx.record, ctx.record.key, ctx.obs.signals) ? [setState(ctx, 'ANALYZING', REVIEW_AGAIN)] : [];
}

/** The rules of a review request: `REVIEWING` and `REVIEWED` (FR-320). */
export function decideReview(ctx: StepContext): Action[] {
  return ctx.record.state === 'REVIEWING' ? decideReviewing(ctx) : decideReviewed(ctx);
}
