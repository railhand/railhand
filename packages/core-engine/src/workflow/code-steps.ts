import { AgentResultSchema, PrCommentSchema, PrDescriptionSchema } from '@railhand/core-api';
import type { GateReport } from '../engine/services.ts';
import { excerpt } from '../gates/excerpt.ts';
import { loopDecision } from '../gates/rounds.ts';
import type { Action, CommitPushAction } from './actions.ts';
import { afterBaseCheck, checkAfterReview, checkBase, checksLeft, needsBaseCheck, rebasingBeforePr, reviewedBeforeRebase } from './base-check.ts';
import { deliver } from './delivery-steps.ts';
import { isHandled, partMarker, stagePrompt } from './ids.ts';
import { blockPartAtRoundLimit, lastOf, nextRound, nextUnitId, partContext, partUnit, pendingPartIds, setPart, subTaskOf } from './part-helpers.ts';
import { planProblemFailure, planProblemMarker } from './plan-problem.ts';
import type { PartContext } from './part-helpers.ts';
import { decideWaitingPrFix } from './pr-steps.ts';
import { findingsText } from './spec-docs.ts';
import { blocking } from './step-helpers.ts';
import type { GatesDone, Outcome, RebaseDone, UnitDone } from './types.ts';

/** The prompts of the code units. A finished one is followed by the gates. */
export const CODE_UNITS: readonly string[] = ['implement-part', 'fix-gate', 'fix-findings', 'resolve-conflicts', 'handle-pr-comment'];

const MAX_EXCERPT_LINES = 200;

/** The branch name of a part: `ai/<sub-task key>-<slug>` in lower case. */
export function branchOf(pc: PartContext): string {
  return pc.part.branch ?? `ai/${subTaskOf(pc)}-${pc.part.slug}`.toLowerCase();
}

/** The first delivery of a part: the states before the pull request (workflow section 2). */
function inFirstDelivery(pc: PartContext): boolean {
  const { part } = pc;
  const early = ['CODING', 'GATES', 'AI_REVIEW'];
  return early.includes(part.state) || (part.state === 'FIXING' && part.stateBefore !== undefined && early.includes(part.stateBefore));
}

/** The first run of a part: a checkout on a new branch, then `implement-part` (AC-310.2). */
export function startCoding(pc: PartContext): Action[] {
  const { record, part } = pc;
  return [
    setPart(pc, 'CODING', 'all first plans passed and the blocking parts are done', { patch: { branch: branchOf(pc) } }),
    { kind: 'create-checkout', storyKey: record.key, part: part.number, from: part.pr === undefined ? 'default' : 'branch' },
    partUnit(pc, 'implement-part'),
  ];
}

function gatesRun(pc: PartContext, stage: 'fix' | 'pre-pr' | 'review'): Action {
  const prompt = stagePrompt(stage);
  return { kind: 'run-code-gates', storyKey: pc.record.key, part: pc.part.number, stage, round: nextRound(pc, prompt) };
}

/** A result of a code unit: check for a plan problem, then run the gates (AC-310.3, AC-311.1). */
function afterCodeUnit(pc: PartContext, outcome: UnitDone): Action[] {
  const { record, part } = pc;
  const parsed = AgentResultSchema.safeParse(outcome.result);
  if (!parsed.success) return [{ kind: 'log', storyKey: record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const failure = planProblemFailure(outcome, { storyKey: record.key, partNumber: part.number, state: part.state, time: pc.now.toISOString() });
  if (failure !== undefined) {
    const id = planProblemMarker(record.key, part.number, outcome.id);
    if (isHandled(record, id)) return [];
    return [{ kind: 'report-failure', failure }, { kind: 'update-record', storyKey: record.key, handle: [id] }];
  }
  const to = part.state === 'CODING' || part.state === 'FIXING' ? [setPart(pc, 'GATES', part.state === 'CODING' ? 'coding ended' : 'the fix ended')] : [];
  return [...to, gatesRun(pc, 'fix')];
}

/** The answer of the agent to a bot comment: a reply only, or a fix that goes through the gates (AC-313.2). */
function afterBotComment(pc: PartContext, outcome: UnitDone): Action[] {
  const parsed = PrCommentSchema.safeParse(outcome.result);
  if (!parsed.success) return [{ kind: 'log', storyKey: pc.record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const threadId = outcome.ref;
  if (threadId === undefined) return [];
  if (parsed.data.action === 'fix') {
    const to = pc.part.state === 'FIXING' ? [setPart(pc, 'GATES', 'the fix ended')] : [];
    return [{ kind: 'update-delivery', storyKey: pc.record.key, part: pc.part.number, patch: { pendingThread: { id: threadId, reply: parsed.data.reply } } }, ...to, gatesRun(pc, 'fix')];
  }
  const reply: Action = { kind: 'reply-thread', storyKey: pc.record.key, part: pc.part.number, threadId, reply: parsed.data.reply, withCommitLink: false, resolve: false, idempotencyKey: partMarker(pc.record.key, 'reply', pc.part.number, nextRound(pc, 'handle-pr-comment')) };
  if (parsed.data.needsHuman === true) {
    const firstLine = (parsed.data.reply.split('\n')[0] ?? '').trim();
    const note = firstLine === '' ? `thread ${threadId}` : `thread ${threadId}: ${firstLine}`;
    return [
      reply,
      { kind: 'update-delivery', storyKey: pc.record.key, part: pc.part.number, patch: { needsHumanThreads: [note] } },
      setPart(pc, 'PR_REVIEW', 'pull request comment answered (needs human)', { handle: pendingPartIds(pc) }),
    ];
  }
  const reason = pc.policy.answersEveryThread ? 'pull request comment answered' : 'bot comment answered';
  return [reply, setPart(pc, 'PR_REVIEW', reason, { handle: pendingPartIds(pc) })];
}

function afterPrDescription(pc: PartContext, outcome: UnitDone): Action[] {
  const parsed = PrDescriptionSchema.safeParse(outcome.result);
  if (!parsed.success) return [{ kind: 'log', storyKey: pc.record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const open: Action = { kind: 'open-or-update-pr', storyKey: pc.record.key, part: pc.part.number, text: parsed.data, openComments: [], warnings: [], idempotencyKey: partMarker(pc.record.key, 'pr', pc.part.number, nextRound(pc, 'write-pr-description')) };
  return [open, setPart(pc, 'PR_REVIEW', 'pull request opened', { handle: pendingPartIds(pc) })];
}

function afterUnit(pc: PartContext, outcome: UnitDone): Action[] {
  if (outcome.promptId === 'handle-pr-comment') return afterBotComment(pc, outcome);
  if (outcome.promptId === 'write-pr-description') return afterPrDescription(pc, outcome);
  if (CODE_UNITS.includes(outcome.promptId)) return afterCodeUnit(pc, outcome);
  return [];
}

/**
 * The commands of the checks that broke the gate. `report.command` also lists the commands of checks that passed, for example the
 * secret scan of Gate 5. A broken check without a command gives the name of the gate.
 */
function failedCommand(report: GateReport): string {
  const checks = report.checks ?? [];
  const broken = checks.filter((check) => check.status === 'FAILED' || check.status === 'ERROR');
  const commands = checks.length === 0 ? report.command : broken.flatMap((check) => (check.command === undefined ? [] : [check.command])).join(', ');
  return commands === '' ? `Gate ${String(report.gate)}` : commands;
}

/** The text of the fix input for one failed gate (AC-410.1, AC-406.2). */
function fixVariables(report: GateReport): Record<string, string> {
  const log = excerpt(report.excerpt, MAX_EXCERPT_LINES);
  return { failedCommand: failedCommand(report), logExcerpt: `${report.reason}\n${log}`.trim() };
}

/** A failed gate starts a fix round or blocks the part at the limit (AC-311.1, AC-311.2). */
function afterFailure(pc: PartContext, failed: GateReport[], stage: string): Action[] {
  const { part, cfg } = pc;
  const decision = loopDecision('gates', part.counters.gateRounds, cfg.limits.maxFixRounds);
  const names = failed.map((report) => `Gate ${String(report.gate)}`).join(', ');
  if (decision.state !== 'FIXING') return blockPartAtRoundLimit(pc, part.counters.gateRounds, `${names} still failed after ${String(part.counters.gateRounds)} fix rounds (limit ${String(cfg.limits.maxFixRounds)}).`, failed);
  const first = failed[0];
  if (first === undefined) return [];
  const review = failed.find((report) => report.gate === 6);
  const start = part.state === 'FIXING' || part.state === 'REBASING' ? [] : [setPart(pc, 'FIXING', `${names} failed in ${stage}`, { stateBefore: part.state })];
  if (review !== undefined) return [...start, partUnit(pc, 'fix-findings', { variables: { findings: findingsText(blocking(review.findings)) }, partCounter: 'gateRounds' })];
  return [...start, partUnit(pc, 'fix-gate', { variables: fixVariables(first), partCounter: 'gateRounds' })];
}

/**
 * The unit for the commit trailer: the unit or rebase step that made the last change. `commitAll` skips a trailer that the branch has
 * already, so without such a step, as after `resume`, the last pending run gives the ID. An ID that repeats would leave changes uncommitted.
 */
function lastCodeUnitId(pc: PartContext): string {
  const unit = [...pc.outcomes].reverse().find((outcome: Outcome) => (outcome.step === 'unit' && outcome.ok && CODE_UNITS.includes(outcome.promptId)) || outcome.step === 'rebase');
  return (unit ?? pc.outcomes.at(-1))?.id ?? nextUnitId(pc, 'implement-part');
}

function commitAction(pc: PartContext, push: boolean, force = false): CommitPushAction {
  const { record, part } = pc;
  const commit = { type: pc.policy.commitType, title: part.title.replace(/^\[AI\]\s*\d+\s*/, ''), unitId: lastCodeUnitId(pc) };
  const key = partMarker(record.key, push ? 'push' : 'commit', part.number);
  return { kind: 'commit-push', storyKey: record.key, part: part.number, push, ...(force ? { force } : {}), commit, idempotencyKey: `${key}:${commit.unitId}` };
}

/**
 * The part returns to `AI_REVIEW`. After a rebase its conflict rounds start again at 0 (AC-316.4), as after a rebase of a pull request,
 * so the rounds of two rebases are never added up.
 */
function backToReview(pc: PartContext, reason: string): Action {
  return setPart(pc, 'AI_REVIEW', reason, pc.part.state === 'REBASING' ? { patch: { counters: { rebaseRounds: 0 } } } : {});
}

/** Reviewed work that rebased goes to the last check of the default branch, or to the pull request when no check is left (AC-316.6). */
function afterReviewedRebase(pc: PartContext): Action[] {
  const back = pc.part.state === 'AI_REVIEW' ? [] : [backToReview(pc, 'rebased, gates passed, no new review')];
  if (checksLeft(pc)) return [commitAction(pc, false), ...back, checkBase(pc)];
  return [commitAction(pc, true), ...back, partUnit(pc, 'write-pr-description')];
}

/**
 * The pre-pr gates passed: commit locally, then Gate 6. A part without a pull request first checks the default branch, and a part that
 * rebased before its pull request returns to `AI_REVIEW` (workflow section 2). A rebase does not repeat a passed Gate 6.
 */
function afterPrePr(pc: PartContext): Action[] {
  const { part } = pc;
  const rebasing = part.state === 'REBASING';
  // No Gate 6: a `pr-fix` story has no spec (AC-321.5), and a part with a pull request passed it before the pull request (AC-316.3).
  if (!pc.policy.reviewsSpec || (rebasing && part.pr !== undefined)) return deliver(pc, commitAction(pc, true, rebasing));
  if (reviewedBeforeRebase(pc)) return afterReviewedRebase(pc);
  const early = inFirstDelivery(pc) || rebasingBeforePr(pc);
  const state = early && part.state !== 'AI_REVIEW' ? [backToReview(pc, rebasingBeforePr(pc) ? 'rebased, gates passed, before the pull request' : 'gates passed')] : [];
  const next = early && inFirstDelivery(pc) && needsBaseCheck(pc) ? checkBase(pc) : gatesRun(pc, 'review');
  return [commitAction(pc, false), ...state, next];
}

/** Gates 2 to 5 passed in `fix` mode: the full check comes next. In `pre-pr` mode the work is committed before the review (AC-312.1). */
function afterPass(pc: PartContext, stage: string): Action[] {
  if (stage === 'gates-fix') return [gatesRun(pc, 'pre-pr')];
  if (stage === 'gates-pre-pr') return afterPrePr(pc);
  if (stage === 'gate-6' && pc.part.pr === undefined && needsBaseCheck(pc)) return [checkBase(pc)];
  return deliver(pc, commitAction(pc, true, pc.part.state === 'REBASING'));
}

/** The Gate 5 conflicts of a gate run. The key of the dependency write uses the round of the run, which does not change when the record is saved. */
function conflictActions(pc: PartContext, failed: GateReport[], round: number): Action[] | undefined {
  const conflicts = failed.flatMap((report) => report.conflicts ?? []);
  if (conflicts.length === 0) return undefined;
  const { record, part } = pc;
  const others = [...new Set(conflicts.map((conflict) => conflict.part))].filter((number) => number !== part.number);
  const edges = others.map((other) => ({ from: Math.min(part.number, other), to: Math.max(part.number, other) }));
  // The later parts move back to `PLANNED`. They stop when one of these writes fails, so they do not go on without the link (AC-702.10).
  const later = record.parts.filter((other) => other.number > part.number && others.includes(other.number) && other.state !== 'DONE');
  const alsoStops = later.map((other) => other.number);
  const actions: Action[] = [{ kind: 'set-dependencies', storyKey: record.key, edges, alsoStops, idempotencyKey: partMarker(record.key, 'conflict', part.number, round) }];
  for (const other of later) {
    const oc = partContext(pc, other);
    actions.push({ ...setPart(oc, 'PLANNED', `part ${String(part.number)} changes the same files`, { handle: pendingPartIds(oc) }), alsoStops: [other.number] });
  }
  if (others.some((other) => other < part.number)) {
    actions.push({ kind: 'remove-checkout', storyKey: record.key, part: part.number }, setPart(pc, 'PLANNED', 'an earlier part changes the same files', { handle: pendingPartIds(pc) }));
    return actions;
  }
  return [...actions, ...afterFailure(pc, failed, 'the touches check')];
}

function afterGates(pc: PartContext, outcome: GatesDone): Action[] {
  const failed = outcome.results.filter((report) => report.status === 'FAILED');
  if (failed.length > 0) return conflictActions(pc, failed, outcome.round) ?? afterFailure(pc, failed, outcome.promptId);
  return afterPass(pc, outcome.promptId);
}

/** The rule of the part states `CODING`, `GATES`, `AI_REVIEW`, `FIXING` and `REBASING` after a unit or a gate run (FR-310 to FR-312). */
export function decideCode(pc: PartContext): Action[] {
  const last = lastOf(pc);
  if (last === undefined) {
    if (pc.part.state === 'CODING') return [{ kind: 'create-checkout', storyKey: pc.record.key, part: pc.part.number, from: pc.part.pr === undefined ? 'default' : 'branch' }, partUnit(pc, 'implement-part')];
    return decideWaitingPrFix(pc) ?? [gatesRun(pc, 'fix')];
  }
  if (!last.ok) return [];
  if (last.step === 'unit') return afterUnit(pc, last);
  if (last.step === 'gates') return afterGates(pc, last);
  if (last.step === 'rebase') return afterCheck(pc, last);
  return [];
}

/** The result of the check of the default branch (before the pull request). Another rebase outcome is handled by `decideRebasing`. */
function afterCheck(pc: PartContext, outcome: RebaseDone): Action[] {
  if (checkAfterReview(pc, outcome) && outcome.moved !== true) return deliver(pc, commitAction(pc, true));
  return afterBaseCheck(pc, outcome, gatesRun(pc, 'review')) ?? [];
}
