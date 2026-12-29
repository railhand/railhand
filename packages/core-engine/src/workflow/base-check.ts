import type { Action } from './actions.ts';
import { isHandled, reviewPassedMarker, roundKey } from './ids.ts';
import { nextRound, pendingPartIds, setPart } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';
import type { RebaseDone } from './types.ts';

/**
 * The check of the default branch before the pull request (workflow section 2: `AI_REVIEW` to `REBASING` "default branch moved,
 * before the PR"). A part without a pull request has no "behind" flag from the code host, so the executor fetches `origin`
 * and looks for commits of the default branch that the part branch does not have (`rebase` step `check`).
 */

/**
 * How many rebase steps one part may make for each fix round that the story allows, before it stops checking the default branch.
 * The number of steps counts every `rebase` action (`check`, `start` and `continue`), so one rebase uses two or more of them.
 * A default branch that moves all the time must not loop for ever (NFR-05). The conflict rounds have their own limit (AC-316.4).
 */
const CHECKS_PER_ROUND = 3;

/** True while the part has not used all its checks of the default branch (NFR-05). */
export function checksLeft(pc: PartContext): boolean {
  return (pc.obs.rounds[roundKey('rebase', pc.part.number)] ?? 0) < CHECKS_PER_ROUND * pc.cfg.limits.maxFixRounds;
}

/** True when the part is in the first delivery and has no pull request, so the check applies. */
export function needsBaseCheck(pc: PartContext): boolean {
  const { part } = pc;
  return part.pr === undefined && part.state !== 'REBASING' && checksLeft(pc);
}

/** True for a part that rebases before its first pull request. It returns to `AI_REVIEW` after its gates passed. */
export function rebasingBeforePr(pc: PartContext): boolean {
  return pc.part.state === 'REBASING' && pc.part.stateBefore === 'AI_REVIEW' && pc.part.pr === undefined;
}

/** The check step. */
export function checkBase(pc: PartContext): Action {
  return { kind: 'rebase', storyKey: pc.record.key, part: pc.part.number, step: 'check', round: nextRound(pc, 'rebase') };
}

/** The marker of a passed review of the current work. A new `implement-part` run gives a new marker, so new work gets a new review. */
function reviewMarker(pc: PartContext): string {
  return reviewPassedMarker(pc.record.key, pc.part.number, pc.obs.rounds[roundKey('implement-part', pc.part.number)] ?? 0);
}

/** True when Gate 6 passed for a part without a pull request and the part rebased after that. Gate 6 does not run again (AC-316.6). */
export function reviewedBeforeRebase(pc: PartContext): boolean {
  return pc.part.pr === undefined && isHandled(pc.record, reviewMarker(pc)) && pc.outcomes.some((outcome) => outcome.step === 'rebase' && outcome.check !== true);
}

/** True for a check after a passed Gate 6, before the first push: directly after the review, or after a rebase of the reviewed work. */
export function checkAfterReview(pc: PartContext, outcome: RebaseDone): boolean {
  if (outcome.check !== true || pc.part.pr !== undefined) return false;
  const previous = pc.outcomes.at(-2);
  return (previous?.step === 'gates' && previous.promptId === 'gate-6') || reviewedBeforeRebase(pc);
}

/** The result of the check: a moved default branch starts the rebase, else the review continues. `undefined` for an outcome that is not a check. */
export function afterBaseCheck(pc: PartContext, outcome: RebaseDone, review: Action): Action[] | undefined {
  if (outcome.check !== true) return undefined;
  if (outcome.moved !== true) return [review];
  const { record, part } = pc;
  const passed = checkAfterReview(pc, outcome) ? [reviewMarker(pc)] : [];
  return [
    setPart(pc, 'REBASING', 'the default branch moved before the pull request', { stateBefore: 'AI_REVIEW', handle: [...pendingPartIds(pc), ...passed] }),
    { kind: 'create-checkout', storyKey: record.key, part: part.number, from: 'default' },
    { kind: 'rebase', storyKey: record.key, part: part.number, step: 'start', round: nextRound(pc, 'rebase') },
  ];
}
