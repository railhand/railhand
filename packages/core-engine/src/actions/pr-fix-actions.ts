import { mkdir } from 'node:fs/promises';
import { OrchError } from '@railhand/core-api';
import type { PullRequestDetails, RepoRef } from '@railhand/core-api';
import type { AdoptPrAction } from '../workflow/actions.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { saveDelivery } from './delivery.ts';
import { partRecord } from './part-record.ts';
import { subTaskInput } from './subtask-input.ts';

/**
 * Why the orchestrator may not push to this pull request (AC-321.2), or `undefined` when it may. The pull request must be open and its head
 * must be a branch of the repository itself, because the orchestrator pushes to it. A fork, or a head that is the base branch, would
 * make a push change a branch of the base repository. The gates and the diff compare with the default branch, so the base must be that.
 */
function refusalOf(pr: PullRequestDetails, repo: RepoRef, defaultBranch: string): string | undefined {
  if (pr.state === 'closed' || pr.merged) return `is ${pr.merged ? 'merged' : 'closed'}, so there is nothing to change.`;
  if (pr.headRepo !== undefined && pr.headRepo.toLowerCase() !== `${repo.owner}/${repo.name}`.toLowerCase()) return 'comes from a fork, and the orchestrator pushes only to branches of the repository itself.';
  if (pr.headBranch === pr.baseBranch) return 'has the same head branch and base branch, so a push would change the base branch.';
  if (pr.baseBranch !== defaultBranch) return `targets the branch ${pr.baseBranch} and not the default branch ${defaultBranch}.`;
  return undefined;
}

/**
 * Adopts the pull request of a `pr-fix` story (AC-321.2). It becomes part 1 in the state `PR_REVIEW`, with its own branch and its own link,
 * and one sub-task is made for it. The adoption time counts as the last push, so the waits for the required checks start now.
 * A part that exists already means the action ran before, so it does nothing.
 */
export async function adoptPr(ctx: ExecContext, action: AdoptPrAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  if (record.parts.length > 0) return;
  const found = ctx.ports.codeHostOfUrl?.(action.url);
  if (found === undefined) throw new OrchError('permanent', `No code host accepts the pull request URL ${action.url}`, { system: 'code-host' });
  const pr = await found.host.readPullRequest(found.repo, found.number);
  const refusal = refusalOf(pr, found.repo, (await found.host.repoInfo(found.repo)).defaultBranch);
  if (refusal !== undefined) throw new OrchError('permanent', `The pull request ${pr.url} ${refusal}`, { system: 'code-host' });
  const plan = { number: 1, title: `[AI] 01 Answer the comments of pull request ${String(pr.number)}`, slug: 'pr-fix', delivers: `Answer the review comments of ${pr.url}`, requirementIds: [], dependsOn: [], specHash: '' };
  const link = { number: pr.number, url: pr.url };
  const event = { storyKey: action.storyKey, user: record.owner, tool: 'tracker', target: 'part 1', action: 'upsert-subtask', idempotencyKey: action.idempotencyKey };
  const ref = await externalWrite(ctx, event, () => ctx.ports.tracker.upsertSubTask(action.storyKey, subTaskInput(plan, undefined, { state: 'PR_REVIEW', branch: pr.headBranch, pr: link })));
  const subTaskDir = ctx.paths.subTaskDir(action.storyKey, ref.key);
  await mkdir(subTaskDir, { recursive: true });
  await saveDelivery(subTaskDir, (old) => ({ ...old, pushedAt: ctx.clock.now().toISOString(), headSha: pr.headSha }));
  await ctx.update(action.storyKey, (current) => {
    current.parts.push({ ...partRecord(plan, ref.key), state: 'PR_REVIEW', branch: pr.headBranch, pr: link });
  });
}
