import { assertNever } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { isHandled, knowledgeReadyMarker } from './ids.ts';
import { askRound, block } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';
import type { KnowledgeDone, Outcome, StepFailed } from './types.ts';

/** What the knowledge step gives to a state rule. */
export interface KnowledgeProgress {
  /** True when the rule may continue with its own work. */
  ready: boolean;
  /** Actions that belong to the knowledge step. The rule returns them, and adds its own when `ready` is true. */
  actions: Action[];
}

function isKnowledge(outcome: Outcome): outcome is KnowledgeDone | StepFailed {
  return outcome.step === 'knowledge';
}

function newestKnowledge(outcomes: readonly Outcome[]): KnowledgeDone | StepFailed | undefined {
  return [...outcomes].reverse().find(isKnowledge);
}

function afterResult(ctx: StepContext, outcome: KnowledgeDone): KnowledgeProgress {
  const { result } = outcome;
  switch (result.status) {
    case 'ready': {
      const handle = [outcome.id, knowledgeReadyMarker(ctx.record.key)];
      return { ready: true, actions: [{ kind: 'update-record', storyKey: ctx.record.key, handle, patch: { knowledgeVersions: result.versions } }] };
    }
    case 'needs-approval':
      return { ready: false, actions: askRound(ctx, { kind: 'approval', questions: result.round.questions, handle: [outcome.id] }) };
    case 'blocked':
      return { ready: false, actions: block(ctx, result.reason) };
    default:
      return assertNever(result);
  }
}

/**
 * The knowledge step of a story (AC-303.1, FR-501, FR-512). The state rules of `ANALYZING` and `SPEC_DRAFTING` ask it first.
 * `required` is false in `ANALYZING` while the story has no target repository: the analysis finds it.
 */
export function knowledgeStep(ctx: StepContext, required: boolean): KnowledgeProgress {
  const { record, obs } = ctx;
  if (isHandled(record, knowledgeReadyMarker(record.key))) return { ready: true, actions: [] };
  const outcome = newestKnowledge(obs.outcomes);
  if (outcome !== undefined) return outcome.ok ? afterResult(ctx, outcome) : { ready: false, actions: [] };
  if (record.repository === undefined) {
    return required ? { ready: false, actions: block(ctx, 'The story has no target repository, so the knowledge step cannot run.') } : { ready: true, actions: [] };
  }
  const round = (obs.rounds.knowledge ?? 0) + 1;
  return { ready: false, actions: [{ kind: 'prepare-knowledge', storyKey: record.key, repository: record.repository, round }] };
}
