import { assertNever } from '@railhand/core-api';
import type { Action } from './actions.ts';
import { decideAnalyzing } from './analyze-steps.ts';
import { decideControl } from './control-steps.ts';
import { decideParts } from './part-steps.ts';
import { decideRefinement } from './refine-steps.ts';
import { decideReview } from './review-steps.ts';
import { decideSpecDrafting, decideSpecReview } from './spec-steps.ts';
import { block } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';

/**
 * The block of a story whose `spec.json` cannot be read. The rules of the states read the spec and would act as if the story has
 * none. The reason has no path, because it goes to the tracker and the notifiers.
 */
function brokenSpecBlock(ctx: StepContext): Action[] | undefined {
  const idle = ['BLOCKED', 'CANCELLED', 'DONE'].includes(ctx.record.state);
  if (ctx.obs.brokenSpec === undefined || idle) return undefined;
  return block(ctx, 'The file spec/spec.json of the story cannot be read. Repair the file, then resume.');
}

/**
 * The rule of the story state (workflow section 2). One function for each group of states.
 * `cancel`, `resume` and `needs-refinement` come first (FR-317, FR-318), then a broken `spec.json`. `BLOCKED`, `CANCELLED` and `DONE` give no other action here.
 */
export function decideStory(ctx: StepContext): Action[] {
  const first = decideControl(ctx) ?? brokenSpecBlock(ctx);
  if (first !== undefined) return first;
  const { state } = ctx.record;
  switch (state) {
    case 'ANALYZING':
      return decideAnalyzing(ctx);
    case 'NEEDS_REFINEMENT':
      return decideRefinement(ctx);
    case 'SPEC_DRAFTING':
      return decideSpecDrafting(ctx);
    case 'SPEC_REVIEW':
      return decideSpecReview(ctx);
    case 'PLANNING':
    case 'IMPLEMENTING':
    case 'HUMAN_REVIEW':
      return decideParts(ctx);
    case 'REVIEWING':
    case 'REVIEWED':
      return decideReview(ctx);
    case 'BLOCKED':
    case 'CANCELLED':
    case 'DONE':
      return [];
    default:
      return assertNever(state);
  }
}
