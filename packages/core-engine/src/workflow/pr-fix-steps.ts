import type { Action } from './actions.ts';
import { marker } from './ids.ts';
import { knowledgeStep } from './knowledge-step.ts';
import { block, pendingIds, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';

/**
 * The rule of the state `ANALYZING` for a story of the kind `pr-fix` (FR-321). There is no analysis, no spec and no plan:
 * the knowledge step runs, then the pull request becomes the only part of the story and the story goes to `IMPLEMENTING`.
 * The rules of the part state `PR_REVIEW` do the rest.
 */
export function decidePrFixStart(ctx: StepContext): Action[] {
  const url = ctx.record.pullRequestUrl;
  if (url === undefined || !ctx.cfg.acceptsPullRequestUrl(url)) return block(ctx, 'A pr-fix story needs the URL of a pull request that a configured code host accepts.');
  const knowledge = knowledgeStep(ctx, true);
  if (!knowledge.ready) return knowledge.actions;
  const adopt: Action = { kind: 'adopt-pr', storyKey: ctx.record.key, url, idempotencyKey: marker(ctx.record.key, 'adopt') };
  return [...knowledge.actions, adopt, setState(ctx, 'IMPLEMENTING', 'the pull request is adopted', { handle: pendingIds(ctx.obs) })];
}
