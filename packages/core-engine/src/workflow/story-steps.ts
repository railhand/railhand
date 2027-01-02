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
 * The block of a story with a state file that cannot be read. The rules of the states read these files and would act as if the
 * story has none of them. The reason has no path, because it goes to the tracker and the notifiers.
 */
function brokenFilesBlock(ctx: StepContext): Action[] | undefined {
  const idle = ['BLOCKED', 'CANCELLED', 'DONE'].includes(ctx.record.state);
  const names = ctx.obs.brokenFiles?.map((file) => file.name) ?? [];
  if (names.length === 0 || idle) return undefined;
  const files = names.length === 1 ? 'file' : 'files';
  return block(ctx, `The ${files} ${names.join(', ')} of the story cannot be read. Repair the ${files}, then resume.`);
}

/**
 * The rule of the story state (workflow section 2). One function for each group of states.
 * `cancel`, `resume` and `needs-refinement` come first (FR-317, FR-318), then a broken state file. `BLOCKED`, `CANCELLED` and `DONE` give no other action here.
 */
export function decideStory(ctx: StepContext): Action[] {
  const first = decideControl(ctx) ?? brokenFilesBlock(ctx);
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
