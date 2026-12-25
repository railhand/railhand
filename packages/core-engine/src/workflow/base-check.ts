import type { Action } from './actions.ts';
import { nextRound, pendingPartIds, setPart } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';
import type { RebaseDone } from './types.ts';

/**
 * The check of the default branch before the pull request (workflow section 2: `AI_REVIEW` to `REBASING` "default branch moved,
 * before the PR"). A part without a pull request has no "behind" flag from the code host, so the executor fetches `origin`
 * and looks for commits of the default branch that the part branch does not have (`rebase` step `check`).
 */

/** How many checks one part may make for each fix round that the story allows. A default branch that moves all the time must not loop for ever (NFR-05). */
const CHECKS_PER_ROUND = 3;

/** True when the part is in the first delivery and has no pull request, so the check applies. */
export function needsBaseCheck(pc: PartContext): boolean {
  const { part } = pc;
  if (part.pr !== undefined || part.state === 'REBASING') return false;
  const rounds = pc.obs.rounds[`rebase@${String(part.number)}`] ?? 0;
  return rounds < CHECKS_PER_ROUND * pc.cfg.limits.maxFixRounds;
}

/** True for a part that rebases before its first pull request. It returns to `AI_REVIEW` after its gates passed. */
export function rebasingBeforePr(pc: PartContext): boolean {
  return pc.part.state === 'REBASING' && pc.part.stateBefore === 'AI_REVIEW' && pc.part.pr === undefined;
}

/** The check step. */
export function checkBase(pc: PartContext): Action {
  return { kind: 'rebase', storyKey: pc.record.key, part: pc.part.number, step: 'check', round: nextRound(pc, 'rebase') };
}

/** True when the last outcome is the check after Gate 6, immediately before the first push. */
export function checkAfterReview(pc: PartContext, outcome: RebaseDone): boolean {
  if (outcome.check !== true || pc.part.pr !== undefined) return false;
  const previous = pc.outcomes.at(-2);
  return previous?.step === 'gates' && previous.promptId === 'gate-6';
}

/** The result of the check: a moved default branch starts the rebase, else the review continues. `undefined` for an outcome that is not a check. */
export function afterBaseCheck(pc: PartContext, outcome: RebaseDone, review: Action): Action[] | undefined {
  if (outcome.check !== true) return undefined;
  if (outcome.moved !== true) return [review];
  const { record, part } = pc;
  return [
    setPart(pc, 'REBASING', 'the default branch moved before the pull request', { stateBefore: 'AI_REVIEW', handle: pendingPartIds(pc) }),
    { kind: 'create-checkout', storyKey: record.key, part: part.number, from: 'default' },
    { kind: 'rebase', storyKey: record.key, part: part.number, step: 'start', round: nextRound(pc, 'rebase') },
  ];
}
