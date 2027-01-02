import { join } from 'node:path';
import { errorMessage, OrchError } from '@railhand/core-api';
import { isDir } from '../platform/files.ts';
import { stripCredentials } from '../work/checkouts.ts';
import type { CommitPushAction, PostPrCommentAction, RebaseAction, ReplyThreadAction, RequestBotReviewAction, RequestReviewersAction } from '../workflow/actions.ts';
import { partUnitId } from '../workflow/ids.ts';
import { settingsOf } from './code-gates.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { readDelivery, saveDelivery } from './delivery.ts';
import { commitAll, continueRebase, fetchOrigin, gitContext, headSha, incomingCommits, isStalePush, pushBranch, startRebase } from './git.ts';
import type { GitContext, PushTarget } from './git.ts';
import { foreignCommitsError, takeRemoteCommits } from './part-branch.ts';
import { makeCheckout } from './part-handlers.ts';
import { findPart, partEnv } from './part-env.ts';
import type { PartEnv } from './part-env.ts';
import { emailsOfPeople, publicText } from './public-text.ts';
import { saveOutcome } from './outcomes.ts';
import { addHandled } from './record-actions.ts';

/** The commit message of the repository format (AC-312.1). Default: Conventional Commits with the sub-task key. */
export function commitMessage(format: string | undefined, type: string, title: string, subTaskKey: string): string {
  if (format?.includes('{') === true) return format.replaceAll('{type}', type).replaceAll('{title}', title).replaceAll('{key}', subTaskKey);
  return `${type}: ${title} (${subTaskKey})`;
}

function needPr(env: PartEnv): { number: number; url: string } {
  if (env.part.pr === undefined) throw new OrchError('permanent', `Part ${String(env.part.number)} has no pull request`, { system: 'code-host' });
  return env.part.pr;
}

function needBranch(env: PartEnv): string {
  if (env.part.branch === undefined) throw new OrchError('permanent', `Part ${String(env.part.number)} has no branch`, { system: 'code-host' });
  return env.part.branch;
}

/**
 * A rebase that ends in `HUMAN_REVIEW` removes the checkout before the new state is saved. After a kill between the two, the
 * part is still `REBASING` and the push runs again. The rebased branch is on the remote then, so a new clone of it is enough
 * (AC-316.36). The later steps of the rebase need no checkout.
 */
async function restoreCheckout(ctx: ExecContext, action: CommitPushAction, env: PartEnv): Promise<void> {
  if (env.part.state !== 'REBASING' || env.part.stateBefore !== 'HUMAN_REVIEW' || (await isDir(env.checkoutDir))) return;
  await makeCheckout(ctx, { kind: 'create-checkout', storyKey: action.storyKey, part: action.part, from: 'branch' });
}

/**
 * Commits the work of the part with the trailer of the unit, and pushes the branch (AC-312.1). A retry finds the commit by its trailer.
 * `force` pushes with `--force-with-lease` to the branch of the part only (AC-316.3). The lease is the last head of the remote that
 * Railhand knows, so a commit of another person stops the push (AC-316.7).
 */
export async function commitPush(ctx: ExecContext, action: CommitPushAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const branch = needBranch(env);
  await restoreCheckout(ctx, action, env);
  const git = gitContext(ctx, env.checkoutDir, await env.host.gitAuthEnv(env.repo));
  const settings = await settingsOf(ctx, env.repository);
  const message = commitMessage(settings.commitFormat, action.commit.type, action.commit.title, env.subTaskKey);
  const { defaultBranch, cloneUrl } = await env.host.repoInfo(env.repo);
  await commitAll(git, message, action.commit.unitId, `origin/${defaultBranch}`);
  if (!action.push) return;
  const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'git', target: branch, action: 'push', idempotencyKey: action.idempotencyKey };
  const force = action.force === true;
  const expected = force ? (await readDelivery(env.subTaskDir)).headSha : undefined;
  const target = { url: stripCredentials(cloneUrl), repositoryDir: join(ctx.paths.pushDir, `${env.subTaskKey}.git`) };
  await externalWrite(ctx, event, () => pushPartBranch(git, target, branch, force, expected));
  const sha = await headSha(git);
  // `pushedAt` is the time when the branch last moved. A repeat of the push with the same commit (after a kill) must not move it,
  // else a bot review that came after the first push would count as older than the push and the part would wait for it for ever.
  await saveDelivery(env.subTaskDir, (old) => ({ ...old, pushedAt: old.headSha === sha && old.pushedAt !== undefined ? old.pushedAt : ctx.clock.now().toISOString(), headSha: sha }));
}

/** The push of a part branch. A refused push means that the remote has commits of another person. */
async function pushPartBranch(git: GitContext, target: PushTarget, branch: string, force: boolean, expected: string | undefined): Promise<void> {
  try {
    await pushBranch(git, target, branch, force, expected);
  } catch (error) {
    throw isStalePush(error) ? foreignCommitsError(branch, git.cwd, error) : error;
  }
}

/** Requests the human reviewers (AC-314.1). With no reviewer in the config nothing is requested. */
export async function requestReviewers(ctx: ExecContext, action: RequestReviewersAction): Promise<void> {
  if (action.users.length === 0 && action.teams.length === 0) return;
  const env = await partEnv(ctx, action.storyKey, action.part);
  const pr = needPr(env);
  const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'code-host', target: String(pr.number), action: 'request-reviewers' };
  await externalWrite(ctx, event, () => env.host.requestReviewers(env.repo, pr.number, action.users, action.teams));
}

/** Requests the bot review and saves for which commit it was asked (AC-313.1). A code host without a bot review is saved as disabled. */
export async function requestBotReview(ctx: ExecContext, action: RequestBotReviewAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const pr = needPr(env);
  const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'code-host', target: String(pr.number), action: 'request-bot-review' };
  const answer = await externalWrite(ctx, event, () => env.host.requestBotReview(env.repo, pr.number));
  const details = await env.host.readPullRequest(env.repo, pr.number);
  await saveDelivery(env.subTaskDir, (old) => ({ ...old, botRequestedFor: details.headSha, botRequestedAt: ctx.clock.now().toISOString(), ...(answer === 'disabled' ? { botDisabled: true } : {}) }));
}

/**
 * Replies to a thread, saves its ID in `handledThreadIds` and resolves it when the rule says so (AC-313.2, AC-313.3).
 * Only a thread that a bot opened is resolved. The reply carries the hidden key of the write. A retry after a kill
 * finds the key in the thread and does not reply again.
 */
export async function replyThread(ctx: ExecContext, action: ReplyThreadAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const pr = needPr(env);
  const delivery = await readDelivery(env.subTaskDir);
  const thread = (await env.host.listReviewThreads(env.repo, pr.number)).find((entry) => entry.id === action.threadId);
  if (!env.part.handledThreadIds.includes(action.threadId)) {
    const marker = `<!-- ${action.idempotencyKey} -->`;
    if (thread?.comments.some((comment) => comment.body.includes(marker)) !== true) {
      const link = action.withCommitLink && delivery.headSha !== undefined ? `\n\nFixed in ${pr.url}/commits/${delivery.headSha}` : '';
      const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'code-host', target: action.threadId, action: 'reply-thread', idempotencyKey: action.idempotencyKey };
      const reply = publicText(ctx, action.reply, emailsOfPeople(thread));
      await externalWrite(ctx, event, () => env.host.replyToThread(env.repo, pr.number, action.threadId, `${reply}${link}\n\n${marker}`));
    }
    await ctx.update(action.storyKey, (record) => {
      findPart(record, action.part).handledThreadIds.push(action.threadId);
    });
  }
  if (action.resolve && thread?.authorType === 'Bot' && !thread.isResolved) {
    await externalWrite(ctx, { storyKey: action.storyKey, user: env.record.owner, tool: 'code-host', target: action.threadId, action: 'resolve-thread' }, () => env.host.resolveThread(env.repo, action.threadId));
  }
  if (delivery.pendingThread?.id === action.threadId) {
    await saveDelivery(env.subTaskDir, (old) => {
      const next = { ...old };
      delete next.pendingThread;
      return next;
    });
  }
}

/**
 * Posts a comment on the pull request as a review of the kind `COMMENT`. One key posts once.
 * The body carries the hidden key of the write. A retry after a kill finds the key in the reviews and does not post again.
 * With `bestEffort` a failure is only logged.
 */
export async function postPrComment(ctx: ExecContext, action: PostPrCommentAction): Promise<void> {
  try {
    await commentOnce(ctx, action);
  } catch (error) {
    if (action.bestEffort !== true) throw error;
    ctx.options.logger?.warn('The comment on the pull request could not be posted', { storyKey: action.storyKey, part: action.part, error: errorMessage(error) });
  }
}

async function commentOnce(ctx: ExecContext, action: PostPrCommentAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  if (env.record.handled.commentIds.includes(action.idempotencyKey) || env.part.pr === undefined) return;
  const { number } = env.part.pr;
  const marker = `<!-- ${action.idempotencyKey} -->`;
  if (!(await env.host.listReviews(env.repo, number)).some((review) => review.body.includes(marker))) {
    const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'code-host', target: String(number), action: 'post-pr-comment', idempotencyKey: action.idempotencyKey };
    await externalWrite(ctx, event, () => env.host.createReview(env.repo, number, { body: `${publicText(ctx, action.body)}\n\n${marker}`, comments: [] }));
  }
  await ctx.update(action.storyKey, (record) => {
    addHandled(record, [action.idempotencyKey]);
  });
}

/**
 * One step of a rebase (AC-316.2). `start` fetches and rebases onto `origin/<default>`, `continue` marks the resolved files and continues.
 * `check` only fetches and says if the default branch has new commits (`moved`), for a part before its pull request.
 * The result is an outcome with the files that still have conflicts. The commits that came in are kept in `ref`, for the agent.
 */
export async function rebase(ctx: ExecContext, action: RebaseAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const info = await env.host.repoInfo(env.repo);
  const git = gitContext(ctx, env.checkoutDir, await env.host.gitAuthEnv(env.repo));
  const base = `origin/${info.defaultBranch}`;
  let incoming: string | undefined;
  let files: string[];
  if (action.step === 'check') {
    // Only a fetch and a look at the commits that came in: nothing in the checkout changes (the part has no pull request yet).
    await fetchOrigin(git);
    incoming = await incomingCommits(git, base);
    files = [];
  } else if (action.step === 'start') {
    // The fetch of the part branch comes first: a rebase of an old local branch would remove the commits of other people with the push.
    await takeRemoteCommits(git, needBranch(env), env.subTaskDir);
    incoming = await incomingCommits(git, base);
    files = await startRebase(git, base);
  } else {
    files = await continueRebase(git, base);
  }
  const id = partUnitId(action.storyKey, action.part, 'rebase', action.round);
  const outcome = { id, step: 'rebase' as const, ok: true as const, promptId: 'rebase', round: action.round, partNumber: action.part, conflicts: files, clean: files.length === 0, ...(incoming === undefined || incoming === '' ? {} : { ref: incoming }), ...(action.step === 'check' ? { check: true, moved: incoming !== '' } : {}) };
  await saveOutcome(ctx.paths.storyDir(action.storyKey), outcome, ctx.clock.now());
  await ctx.runLog(action.storyKey).append({ kind: 'rebase', storyKey: action.storyKey, part: action.part, step: action.step, conflicts: files });
}
