import type { Action } from './actions.ts';
import { decideCode } from './code-steps.ts';
import { blockPart, lastOf, nextRound, partUnit } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';
import type { RebaseDone } from './types.ts';

function rebaseStep(pc: PartContext, step: 'start' | 'continue'): Action {
  return { kind: 'rebase', storyKey: pc.record.key, part: pc.part.number, step, round: nextRound(pc, 'rebase') };
}

/** The commits of the default branch that came in, as the first rebase step saw them. */
function newCommits(pc: PartContext): string {
  const first = pc.outcomes.find((outcome): outcome is RebaseDone => outcome.step === 'rebase' && outcome.ref !== undefined);
  return first?.ref ?? '';
}

function afterRebase(pc: PartContext, outcome: RebaseDone): Action[] {
  const { part, cfg } = pc;
  if (outcome.clean) return [{ kind: 'run-code-gates', storyKey: pc.record.key, part: part.number, stage: 'fix', round: nextRound(pc, 'gates-fix') }];
  if (part.counters.rebaseRounds >= cfg.limits.maxFixRounds) {
    return blockPart(pc, `The rebase has conflicts after ${String(part.counters.rebaseRounds)} rounds (limit ${String(cfg.limits.maxFixRounds)}). Files with conflicts:\n${outcome.conflicts.map((file) => `- ${file}`).join('\n')}`);
  }
  const variables = { conflictedFiles: outcome.conflicts.join('\n'), newCommits: newCommits(pc) };
  return [partUnit(pc, 'resolve-conflicts', { variables, partCounter: 'rebaseRounds' })];
}

/**
 * The rule of the part state `REBASING` (FR-316). The steps are: rebase, resolve the conflicts with the agent, continue the rebase,
 * then the gates. The gates and their fix rounds use the rule of the code states, and the part keeps the state `REBASING` until it is pushed.
 */
export function decideRebasing(pc: PartContext): Action[] {
  const last = lastOf(pc);
  if (last === undefined) return [{ kind: 'create-checkout', storyKey: pc.record.key, part: pc.part.number, from: pc.part.pr === undefined ? 'default' : 'branch' }, rebaseStep(pc, 'start')];
  if (!last.ok) return [];
  if (last.step === 'rebase') return afterRebase(pc, last);
  if (last.step === 'unit' && last.promptId === 'resolve-conflicts') return [rebaseStep(pc, 'continue')];
  return decideCode(pc);
}
