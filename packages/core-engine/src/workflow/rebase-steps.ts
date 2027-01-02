import { AgentResultSchema } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { decideCode } from './code-steps.ts';
import { blockPart, blockPartAtRoundLimit, lastOf, nextRound, partUnit } from './part-helpers.ts';
import type { PartContext } from './part-helpers.ts';
import type { RebaseDone, UnitDone } from './types.ts';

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
    return blockPartAtRoundLimit(pc, part.counters.rebaseRounds, `The rebase has conflicts after ${String(part.counters.rebaseRounds)} rounds (limit ${String(cfg.limits.maxFixRounds)}). Files with conflicts:\n${outcome.conflicts.map((file) => `- ${file}`).join('\n')}`);
  }
  const variables = { conflictedFiles: outcome.conflicts.join('\n'), newCommits: newCommits(pc) };
  return [partUnit(pc, 'resolve-conflicts', { variables, partCounter: 'rebaseRounds' })];
}

/**
 * A resolve run can say that both sides cannot be met together (`planProblem`). Then the rebase must not continue, because the
 * continue would commit files that are not resolved. The part is blocked, and a `resume` starts the rebase again (AC-316.2).
 * The rebase has no arc back to `PLANNING`, so the Team Lead is not asked for a `replan`.
 */
function afterResolve(pc: PartContext, outcome: UnitDone): Action[] {
  const parsed = AgentResultSchema.safeParse(outcome.result);
  const problem = parsed.success ? parsed.data.planProblem : undefined;
  if (problem === undefined) return [rebaseStep(pc, 'continue')];
  const missing = problem.missing.length === 0 ? '' : `\nMissing: ${problem.missing.join(', ')}`;
  const files = new Set(pc.outcomes.flatMap((entry) => (entry.step === 'rebase' ? entry.conflicts : [])));
  return blockPart(pc, `The conflicts of the rebase cannot be resolved with the plan: ${problem.reason}${missing}\nFiles with conflicts:\n${[...files].map((file) => `- ${file}`).join('\n')}`);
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
  if (last.step === 'unit' && last.promptId === 'resolve-conflicts') return afterResolve(pc, last);
  return decideCode(pc);
}
