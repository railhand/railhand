import type { CheckRun, PullRequestDetails, ReviewThread } from '@railhand/core-api';
import { excerpt } from '../gates/excerpt.ts';
import { loopDecision } from '../gates/rounds.ts';
import type { Action } from './actions.ts';
import { HIDDEN_MARKER_START, isHandled, partMarker } from './ids.ts';
import { blockPart, blockPartAtRoundLimit, deliveryOf, pendingPartIds, partUnit, setPart, subTaskOf } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';
import { notify } from './step-helpers.ts';

const MAX_LOG_LINES = 200;
const PASSING = ['success', 'neutral', 'skipped'];

/** What the required checks say about the head commit (AC-312.4, AC-312.5). */
interface CheckVerdict {
  failed: CheckRun[];
  pending: boolean;
  /** Required checks that have not started. */
  missing: string[];
}

function checkVerdict(pc: PartContext): CheckVerdict {
  const runs = pc.po.checks ?? [];
  const verdict: CheckVerdict = { failed: [], pending: false, missing: [] };
  for (const name of pc.po.requiredChecks ?? []) {
    const run = runs.find((entry) => entry.name === name);
    if (run === undefined) verdict.missing.push(name);
    else if (run.status !== 'completed') verdict.pending = true;
    else if (!PASSING.includes(run.conclusion ?? 'failure')) verdict.failed.push(run);
  }
  return verdict;
}

function minutesSincePush(pc: PartContext): number {
  const pushed = deliveryOf(pc).pushedAt;
  return pushed === undefined ? 0 : (pc.now.getTime() - Date.parse(pushed)) / 60_000;
}

/** The minutes since `start`, or since the last `resume` of the part when that is later. */
function minutesWaited(pc: PartContext, start: string | undefined): number {
  const times = [start, deliveryOf(pc).waitSince].flatMap((time) => (time === undefined ? [] : [Date.parse(time)]));
  return times.length === 0 ? 0 : (pc.now.getTime() - Math.max(...times)) / 60_000;
}

/** How long a required check may run, in minutes: four times `ci.waitMinutes` (NFR-05). */
export function checkRunLimit(pc: Pick<PartContext, 'cfg'>): number {
  return pc.cfg.ci.waitMinutes * 4;
}

/** How long the bot review may take after the request, in minutes: two times `ci.waitMinutes`. A dropped request never answers (NFR-05). */
export function botWaitLimit(pc: Pick<PartContext, 'cfg'>): number {
  return pc.cfg.ci.waitMinutes * 2;
}

/** A required check that has not started after `ci.waitMinutes` goes to the PR report and to a tracker message, once (AC-312.5). */
function missingReport(pc: PartContext, missing: readonly string[], sha: string): Action[] {
  const late = minutesSincePush(pc) >= pc.cfg.ci.waitMinutes ? missing : [];
  const actions: Action[] = [];
  for (const name of late) {
    const id = partMarker(pc.record.key, `ci-missing-${name.replaceAll(/[^A-Za-z0-9]/g, '')}`, pc.part.number);
    const key = `${id}:${sha.slice(0, 8)}`;
    if (isHandled(pc.record, key)) continue;
    const line = `The required check "${name}" has not started after ${String(pc.cfg.ci.waitMinutes)} minutes.`;
    actions.push(
      { kind: 'post-message', storyKey: pc.record.key, issueKey: subTaskOf(pc), message: { marker: key, body: line }, idempotencyKey: key },
      { kind: 'update-delivery', storyKey: pc.record.key, part: pc.part.number, patch: { warnings: [line] } },
      // A `pr-fix` story never rewrites the body of the pull request (AC-321.5).
      ...(pc.policy.ownsPullRequest ? [{ kind: 'open-or-update-pr' as const, storyKey: pc.record.key, part: pc.part.number, openComments: [], warnings: [line], idempotencyKey: `${key}:report` }] : []),
      { kind: 'update-record', storyKey: pc.record.key, handle: [key] },
    );
  }
  return actions;
}

function failedChecksText(pc: PartContext, failed: readonly CheckRun[]): string {
  return failed.map((run) => `Check "${run.name}" failed (${run.conclusion ?? 'failure'}).\n${excerpt(pc.po.checkLogs?.[run.id] ?? '', MAX_LOG_LINES)}`.trim()).join('\n\n');
}

/** The change to `FIXING` of a part that leaves its pull request state. A part that is in `FIXING` already needs no change. */
function enterFixing(pc: PartContext, reason: string): Action[] {
  return pc.part.state === 'FIXING' ? [] : [setPart(pc, 'FIXING', reason, { stateBefore: pc.part.state })];
}

/** A failed required check starts a CI fix round, or blocks the part at the limit (AC-312.4, AC-411.1). */
function ciFix(pc: PartContext, failed: readonly CheckRun[]): Action[] {
  const { part, record } = pc;
  const decision = loopDecision('ci', part.counters.ciRounds, pc.cfg.limits.maxFixRounds);
  if (decision.state !== 'FIXING') return blockPartAtRoundLimit(pc, part.counters.ciRounds, `The required checks still fail after ${String(part.counters.ciRounds)} fix rounds (limit ${String(pc.cfg.limits.maxFixRounds)}): ${failed.map((run) => run.name).join(', ')}.`);
  const findings = failedChecksText(pc, failed);
  return [
    { kind: 'create-checkout', storyKey: record.key, part: part.number, from: 'branch' },
    ...enterFixing(pc, 'a required check failed'),
    partUnit(pc, 'fix-findings', { variables: { findings }, partCounter: 'ciRounds' }),
  ];
}

/** A closed pull request: merged is `DONE`, not merged is `BLOCKED` (AC-314.2). */
function closed(pc: PartContext, pr: PullRequestDetails): Action[] {
  if (!pr.merged) return blockPart(pc, `The pull request ${pr.url} was closed without a merge.`);
  return [{ kind: 'remove-checkout', storyKey: pc.record.key, part: pc.part.number }, setPart(pc, 'DONE', 'the pull request is merged', { handle: pendingPartIds(pc) })];
}

/** The PR is in conflict, or behind and the repository wants an up-to-date branch (AC-316.1). */
function needsRebase(pc: PartContext, pr: PullRequestDetails): boolean {
  return !pr.mergeable || (pr.behind && pc.po.requireUpToDate === true);
}

function startRebase(pc: PartContext): Action[] {
  const { record, part } = pc;
  const round = (pc.obs.rounds[`rebase@${String(part.number)}`] ?? 0) + 1;
  return [
    setPart(pc, 'REBASING', 'the branch is behind or in conflict', { stateBefore: part.state }),
    { kind: 'create-checkout', storyKey: record.key, part: part.number, from: 'branch' },
    { kind: 'rebase', storyKey: record.key, part: part.number, step: 'start', round },
  ];
}

function isOpenThread(pc: PartContext, thread: ReviewThread): boolean {
  if (thread.isResolved || pc.part.handledThreadIds.includes(thread.id)) return false;
  return pc.policy.answersEveryThread ? thread.comments.at(-1)?.body.includes(HIDDEN_MARKER_START) !== true : thread.authorType === 'Bot';
}

function describeThread(pr: PullRequestDetails, thread: ReviewThread): string {
  const place = thread.path === undefined ? '' : `File: ${thread.path}${thread.line === undefined ? '' : `:${String(thread.line)}`}\n`;
  const comments = thread.comments.map((comment) => `${comment.author} (${comment.authorType}): ${comment.body}`).join('\n');
  return `Pull request ${String(pr.number)}: ${pr.title}\nThread: ${thread.id}\n${place}${comments}`;
}

function openCommentLine(thread: ReviewThread): string {
  const first = thread.comments[0];
  const place = thread.path === undefined ? '' : ` (${thread.path}${thread.line === undefined ? '' : `:${String(thread.line)}`})`;
  return `${first?.author ?? 'bot'}${place}: ${first?.body.split('\n')[0] ?? ''}`.trim();
}

/** The part is ready for people (AC-314.1): draft PR stays draft, reviewers, status, notification, checkout removed. A `pr-fix` story leaves the pull request as it is (AC-321.5). */
function humanReview(pc: PartContext, pr: PullRequestDetails, openComments: string[], warnings: string[]): Action[] {
  const { record, part } = pc;
  const host = pc.po.host;
  const sha = pr.headSha.slice(0, 8);
  const message: Action[] = openComments.length === 0 ? [] : [{ kind: 'post-message', storyKey: record.key, issueKey: subTaskOf(pc), message: { marker: `${partMarker(record.key, 'open-comments', part.number)}:${sha}`, body: `Open comments of the bot on ${pr.url}:\n${openComments.map((line) => `- ${line}`).join('\n')}` }, idempotencyKey: `${partMarker(record.key, 'open-comments', part.number)}:${sha}` }];
  const text = { part: part.number, title: `${subTaskOf(pc)} is ready for review`, action: 'Review the pull request', where: pr.url, ownerOnly: true };
  const delivery: Action[] = pc.policy.ownsPullRequest
    ? [
        { kind: 'open-or-update-pr', storyKey: record.key, part: part.number, openComments, warnings, idempotencyKey: `${partMarker(record.key, 'pr-final', part.number)}:${sha}` },
        { kind: 'request-reviewers', storyKey: record.key, part: part.number, users: host?.reviewers ?? [], teams: host?.reviewerTeams ?? [] },
      ]
    : [];
  return [
    ...delivery,
    ...message,
    notify(pc, 'pr-ready', `${partMarker(record.key, 'pr-ready', part.number)}:${sha}`, text),
    { kind: 'remove-checkout', storyKey: record.key, part: part.number },
    setPart(pc, 'HUMAN_REVIEW', 'the required checks passed and the bot review is done', { handle: pendingPartIds(pc) }),
  ];
}

type BotStep = { actions: Action[] } | { done: { openComments: string[]; warnings: string[] } };

/** The bot review request and the wait for it (AC-313.1, AC-313.5). It gives a step, or `undefined` when the bot review is there and the threads are next. */
function botGate(pc: PartContext, pr: PullRequestDetails): BotStep | undefined {
  const { part, record } = pc;
  const host = pc.po.host;
  const delivery = deliveryOf(pc);
  if (host?.botReviewer !== 'copilot') return { done: { openComments: [], warnings: ['Bot review skipped: botReviewer is none.'] } };
  if (delivery.botDisabled === true) return { done: { openComments: [], warnings: ['Bot review skipped: the code host has no bot review.'] } };
  if (delivery.botRequestedFor !== pr.headSha) return { actions: [{ kind: 'request-bot-review', storyKey: record.key, part: part.number }] };
  if (pc.po.botReview !== undefined) return undefined;
  const waited = minutesWaited(pc, delivery.botRequestedAt ?? delivery.pushedAt);
  const limit = botWaitLimit(pc);
  return { actions: waited >= limit ? blockPart(pc, `The bot review did not come within ${String(limit)} minutes after the request. Resume the part to wait again, or review the pull request ${pr.url} yourself.`) : [] };
}

/** The threads that wait for an answer. */
function openThreads(pc: PartContext): ReviewThread[] {
  return (pc.po.threads ?? []).filter((thread) => isOpenThread(pc, thread));
}

/** True when the bot loop used all its rounds (AC-313.4). A `pr-fix` story has no such limit (AC-321.3). */
function atBotLimit(pc: PartContext): boolean {
  return !pc.policy.answersEveryThread && loopDecision('bot', pc.part.counters.botRounds, pc.cfg.limits.maxFixRounds).state === 'HUMAN_REVIEW';
}

/** The run of `handle-pr-comment` for one thread. */
function threadFix(pc: PartContext, pr: PullRequestDetails, thread: ReviewThread): Action[] {
  const { part, record } = pc;
  const variables = { pullRequest: describeThread(pr, thread), ...(pc.policy.answersEveryThread ? { specPart: pc.obs.issue?.text ?? '' } : {}) };
  return [
    { kind: 'create-checkout', storyKey: record.key, part: part.number, from: 'branch' },
    ...enterFixing(pc, 'a comment of the pull request needs an answer'),
    partUnit(pc, 'handle-pr-comment', { variables, partCounter: 'botRounds', ref: thread.id }),
  ];
}

/** The reason of the block. Threads are still open here only when the bot loop has no round left, so the reason names them too. */
function needsHumanReason(needsHuman: readonly string[], open: readonly ReviewThread[]): string {
  const rest = open.length === 0 ? '' : ` (the bot loop has no round left, open comments: ${open.map(openCommentLine).join(' / ')})`;
  return `A pull request comment needs a human decision: ${needsHuman.join(' / ')}${rest}`;
}

/** The first open thread starts `handle-pr-comment`. The bot loop stops at `limits.maxFixRounds`. */
function threadStep(pc: PartContext, pr: PullRequestDetails): BotStep {
  const open = openThreads(pc);
  const first = open[0];
  if (first !== undefined && !atBotLimit(pc)) return { actions: threadFix(pc, pr, first) };
  // A thread that a person must decide blocks the part, also when the bot loop has no round left (AC-313.7).
  const needsHuman = deliveryOf(pc).needsHumanThreads ?? [];
  if (needsHuman.length > 0) return { actions: blockPart(pc, needsHumanReason(needsHuman, open)) };
  return { done: { openComments: open.map(openCommentLine), warnings: [] } };
}

/**
 * The fix unit of a part that went from its pull request to `FIXING` and has no result: the unit did not start yet (no free slot,
 * a restart), or it failed and the Team Lead released it. The reason is not saved, so it is read from the pull request again
 * (AC-312.4, AC-313.2). `undefined` when the pull request shows no reason, then the gates run.
 */
export function decideWaitingPrFix(pc: PartContext): Action[] | undefined {
  const { part } = pc;
  const pr = pc.po.pr;
  const from = part.stateBefore;
  if (part.state !== 'FIXING' || pr?.state !== 'open' || (from !== 'PR_REVIEW' && from !== 'HUMAN_REVIEW')) return undefined;
  const { failed } = checkVerdict(pc);
  if (failed.length > 0) return ciFix(pc, failed);
  const thread = from === 'PR_REVIEW' ? openThreads(pc)[0] : undefined;
  // A thread with a saved fix needs only the gates and the push, which send the saved reply.
  if (thread === undefined || deliveryOf(pc).pendingThread !== undefined || atBotLimit(pc)) return undefined;
  return threadFix(pc, pr, thread);
}

/** The bot review loop (FR-313) or, for a `pr-fix` story, only the threads (FR-321). It gives `actions` to run now, or `done` with the open comments when the part can go to people. */
function botStep(pc: PartContext, pr: PullRequestDetails): BotStep {
  return (pc.policy.answersEveryThread ? undefined : botGate(pc, pr)) ?? threadStep(pc, pr);
}

/** The rule of the part state `PR_REVIEW`: closed, rebase, checks, bot review, then people (FR-312 to FR-314, FR-316). */
export function decidePrReview(pc: PartContext): Action[] {
  const pr = pc.po.pr;
  if (pr === undefined) return [];
  if (pr.state === 'closed') return closed(pc, pr);
  if (needsRebase(pc, pr)) return startRebase(pc);
  const verdict = checkVerdict(pc);
  const report = missingReport(pc, verdict.missing, pr.headSha);
  if (verdict.failed.length > 0) return [...report, ...ciFix(pc, verdict.failed)];
  const late = minutesSincePush(pc) >= pc.cfg.ci.waitMinutes;
  if (verdict.pending && minutesWaited(pc, deliveryOf(pc).pushedAt) >= checkRunLimit(pc)) {
    return [...report, ...blockPart(pc, `A required check still runs ${String(checkRunLimit(pc))} minutes after the push. Resume the part to wait again, or look at the check on ${pr.url}.`)];
  }
  if (verdict.pending || (verdict.missing.length > 0 && !late)) return report;
  const bot = botStep(pc, pr);
  if ('actions' in bot) return [...report, ...bot.actions];
  return [...report, ...humanReview(pc, pr, bot.done.openComments, bot.done.warnings)];
}

/** The rule of the part state `HUMAN_REVIEW`: merged, closed, behind or a check that failed (AC-314.2, AC-316.1). */
export function decideHumanReview(pc: PartContext): Action[] {
  const pr = pc.po.pr;
  if (pr === undefined) return [];
  if (pr.state === 'closed') return closed(pc, pr);
  if (needsRebase(pc, pr)) return startRebase(pc);
  const verdict = checkVerdict(pc);
  return verdict.failed.length > 0 ? ciFix(pc, verdict.failed) : [];
}
