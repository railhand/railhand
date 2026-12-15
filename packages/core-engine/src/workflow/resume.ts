import type { Action } from './actions.ts';
import { deliveryOf, resumedMarker, returnStateOf, setPart } from './part-helpers.ts';
import { effectiveState } from './part-state.ts';
import type { PartContext } from './part-helpers.ts';

const LOOPS = ['gateRounds', 'ciRounds', 'botRounds', 'rebaseRounds'] as const;

/**
 * The counters of the loop that blocked the part. A loop that reached `limits.maxFixRounds` is the one (AC-318.2). The Team Lead can
 * block a loop before the limit, when two rounds in a row make no progress (AC-703.3). Then the loop with the highest count is the
 * one, so `resume` gives it a whole new set of rounds.
 */
function countersAtLimit(pc: PartContext): { gateRounds?: number; ciRounds?: number; botRounds?: number; rebaseRounds?: number } {
  const { counters } = pc.part;
  const max = pc.cfg.limits.maxFixRounds;
  const atLimit = LOOPS.filter((name) => counters[name] >= max);
  const highest = Math.max(...LOOPS.map((name) => counters[name]));
  const blocking = atLimit.length > 0 ? atLimit : highest > 0 ? LOOPS.filter((name) => counters[name] === highest) : [];
  const reset: { gateRounds?: number; ciRounds?: number; botRounds?: number; rebaseRounds?: number } = {};
  for (const name of blocking) reset[name] = 0;
  return reset;
}

/**
 * `resume` of a blocked part: the counter of the loop that blocked goes to 0 and the part returns to its state before (AC-318.2).
 * A part that was in `FIXING` or `REBASING` gets the state that it came from back, so a rebase from `HUMAN_REVIEW` returns there (AC-316.3).
 */
export function resumePart(pc: PartContext): Action[] {
  const back = effectiveState(pc.part);
  const nested = back === 'FIXING' || back === 'REBASING' ? returnStateOf(pc.record, pc.part.number) : undefined;
  const set = setPart(pc, back, 'resume', { patch: { counters: countersAtLimit(pc) }, handle: [resumedMarker(pc.record, pc.part.number)], ...(nested === undefined ? {} : { stateBefore: nested }) });
  // The waits for a check and for the bot review start again, and any saved needs-human PR comments clear so the part can continue after a decision.
  const clearHuman = (deliveryOf(pc).needsHumanThreads?.length ?? 0) > 0 ? { needsHumanThreads: null } : {};
  const waits = pc.part.pr === undefined ? [] : [{ kind: 'update-delivery' as const, storyKey: pc.record.key, part: pc.part.number, patch: { waitSince: pc.now.toISOString(), ...clearHuman } }];
  return [...waits, set];
}
