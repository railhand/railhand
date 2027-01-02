import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { errorMessage } from '@railhand/core-api';
import type { Notification, StoryRecord } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import type { NotifyAction, NotifyInput, PostMessageAction, PostQuestionsAction, PublishSpecAction, ReportFailureAction, StartNewReviewAction, UpsertSubtasksAction } from '../workflow/actions.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { addHandled, applyPatch } from './record-actions.ts';
import { partRecord } from './part-record.ts';
import { readSpecLinks, saveSpecLinks } from './spec-files.ts';
import { subTaskInput } from './subtask-input.ts';

async function ownerOf(ctx: ExecContext, storyKey: string): Promise<string> {
  return (await ctx.load(storyKey)).owner;
}

/**
 * Posts a round of questions (AC-304.1). The hidden marker makes the post idempotent. The record gets the marker
 * and the round counter with the next `set-state`, so a restart before that posts the same round again, not a new one.
 */
export async function postQuestions(ctx: ExecContext, action: PostQuestionsAction): Promise<void> {
  const user = await ownerOf(ctx, action.storyKey);
  const target = `round ${String(action.round.round)}`;
  await externalWrite(ctx, { storyKey: action.storyKey, user, tool: 'tracker', target, action: 'post-questions', idempotencyKey: action.idempotencyKey }, () =>
    ctx.ports.tracker.postQuestions(action.storyKey, action.round),
  );
  const file = join(ctx.paths.storyDir(action.storyKey), 'rounds', `${action.roundKind}-${String(action.round.round)}.json`);
  await atomicWrite(file, JSON.stringify(action.round, null, 2));
}

/** Posts a message to the story. */
export async function postMessage(ctx: ExecContext, action: PostMessageAction): Promise<void> {
  const event = { storyKey: action.storyKey, user: 'orchestrator', tool: 'tracker', target: action.storyKey, action: 'post-message', idempotencyKey: action.idempotencyKey };
  // A message can quote a gate result, for example a line of a changed file, so secrets are hidden as in a notification (AC-804.3).
  const message = { ...action.message, body: ctx.options.mask?.(action.message.body) ?? action.message.body };
  await externalWrite(ctx, event, () => ctx.ports.tracker.postMessage(action.issueKey ?? action.storyKey, message));
}

/** True when the write with this key ended before: the key is in `handled.commentIds` (principle 4, AC-N04.1). */
async function wasDone(ctx: ExecContext, storyKey: string, key: string): Promise<boolean> {
  return (await ctx.load(storyKey)).handled.commentIds.includes(key);
}

/** Saves the key of a write that ended, so a repeat after a kill does not write again. */
async function markDone(ctx: ExecContext, storyKey: string, key: string): Promise<void> {
  await ctx.update(storyKey, (record) => {
    addHandled(record, [key]);
  });
}

/**
 * Publishes the spec and saves the links (AC-305.3). The key of the publish (one for each gate round) is saved when the publish ended,
 * so a repeat after a kill does not publish again. A publish whose links are lost runs again, because publishing is safe to repeat.
 */
export async function publishSpec(ctx: ExecContext, action: PublishSpecAction): Promise<void> {
  if ((await wasDone(ctx, action.storyKey, action.idempotencyKey)) && (await readSpecLinks(ctx.paths.storyDir(action.storyKey))) !== undefined) return;
  const user = await ownerOf(ctx, action.storyKey);
  const event = { storyKey: action.storyKey, user, tool: 'docs', target: action.storyKey, action: 'publish-spec', idempotencyKey: action.idempotencyKey };
  const links = await externalWrite(ctx, event, () => ctx.ports.docs.publishSpec(action.storyKey, action.spec));
  await saveSpecLinks(ctx, action.storyKey, links);
  await ctx.update(action.storyKey, (record) => {
    applyPatch(record, action.patch);
    addHandled(record, [action.idempotencyKey]);
  });
}

/** Starts a new review of the spec (AC-306.3). One key starts one review. */
export async function startNewReview(ctx: ExecContext, action: StartNewReviewAction): Promise<void> {
  if (await wasDone(ctx, action.storyKey, action.idempotencyKey)) return;
  const user = await ownerOf(ctx, action.storyKey);
  const event = { storyKey: action.storyKey, user, tool: 'docs', target: action.storyKey, action: 'start-new-review', idempotencyKey: action.idempotencyKey };
  await externalWrite(ctx, event, () => ctx.ports.docs.startNewReview(action.storyKey));
  await markDone(ctx, action.storyKey, action.idempotencyKey);
}

async function whereOf(ctx: ExecContext, action: NotifyAction): Promise<string> {
  const { notification } = action;
  if (notification.where !== undefined) return notification.where;
  const storyDir = ctx.paths.storyDir(action.storyKey);
  if (notification.whereRef === 'spec-root') {
    const links = await readSpecLinks(storyDir);
    if (links !== undefined) return links.root;
  }
  const issue = await ctx.ports.tracker.readIssue(action.storyKey).catch(() => undefined);
  return issue?.url ?? storyDir;
}

/**
 * Sends a notification once. The idempotency key is saved in `handled.commentIds`, so a repeated action sends nothing.
 * A notifier that fails never fails the step. The dispatcher (`notify/dispatch.ts`) catches the error of each notifier and
 * writes a warning, so the call here returns normally and the key is saved. A failed notification is not sent again.
 * The catch below is only for a port that is not the dispatcher. Then the key is not saved and the action runs again.
 */
export async function notifyPeople(ctx: ExecContext, action: NotifyAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  if (record.handled.commentIds.includes(action.idempotencyKey)) return;
  const { notification } = action;
  const where = await whereOf(ctx, action);
  const copy: NotifyInput = { ...notification };
  delete copy.whereRef;
  const message: Notification = { ...copy, where };
  const event = { storyKey: action.storyKey, user: record.owner, tool: 'notifier', target: action.notification.kind, action: 'notify', idempotencyKey: action.idempotencyKey };
  try {
    await externalWrite(ctx, event, () => ctx.ports.notifier.notify(message));
  } catch (error) {
    ctx.options.logger?.warn('Notifier failed', { kind: action.notification.kind, storyKey: action.storyKey, error: errorMessage(error) });
    return;
  }
  await ctx.update(action.storyKey, (current) => {
    addHandled(current, [action.idempotencyKey]);
  });
}

function savePart(record: StoryRecord, plan: UpsertSubtasksAction['parts'][number], subTaskKey: string): void {
  const index = record.parts.findIndex((part) => part.number === plan.number);
  const existing = record.parts[index];
  if (existing === undefined) {
    record.parts.push(partRecord(plan, subTaskKey));
  } else if (plan.changed === true) {
    // A changed spec sends the part back to planning with new counters (AC-317.2). An open PR and the branch stay.
    const reset = { ...existing, title: plan.title, slug: plan.slug, subTaskKey, state: 'PLANNING' as const, specHash: plan.specHash, dependsOn: plan.dependsOn, counters: { ...partRecord(plan, subTaskKey).counters, replans: existing.counters.replans } };
    delete reset.stateBefore;
    delete reset.removed;
    record.parts[index] = reset;
  } else {
    record.parts[index] = { ...existing, title: plan.title, slug: plan.slug, subTaskKey };
  }
  record.parts.sort((a, b) => a.number - b.number);
}

/** The "blocked by" links of the spec (AC-308.1). The tracker keeps the links of people (AC-308.3). */
async function linkSpecDependencies(ctx: ExecContext, action: UpsertSubtasksAction, user: string): Promise<void> {
  const record = await ctx.load(action.storyKey);
  for (const plan of action.parts.filter((entry) => entry.dependsOn.length > 0)) {
    const own = record.parts.find((part) => part.number === plan.number)?.subTaskKey;
    const keys = plan.dependsOn.flatMap((number) => record.parts.find((part) => part.number === number)?.subTaskKey ?? []);
    if (own === undefined || keys.length === 0) continue;
    const event = { storyKey: action.storyKey, user, tool: 'tracker', target: own, action: 'set-blocked-by', idempotencyKey: `${action.idempotencyKey}:${String(plan.number)}:deps` };
    await externalWrite(ctx, event, () => ctx.ports.tracker.setBlockedBy(own, keys));
  }
}

/**
 * Makes one sub-task for each part and saves the part records with state `PLANNING` (AC-306.4, AC-307.1).
 * The tracker finds an existing sub-task by story key and part number, so a retry after a crash makes no second one (AC-307.2).
 * A changed part goes back to `PLANNING` (AC-317.2). The links of the spec dependencies are set after all sub-tasks exist.
 */
export async function upsertSubtasks(ctx: ExecContext, action: UpsertSubtasksAction): Promise<void> {
  const links = await readSpecLinks(ctx.paths.storyDir(action.storyKey));
  const user = await ownerOf(ctx, action.storyKey);
  for (const plan of action.parts) {
    const link = links?.parts.find((part) => part.number === plan.number)?.link;
    const input = subTaskInput(plan, link);
    const event = { storyKey: action.storyKey, user, tool: 'tracker', target: `part ${String(plan.number)}`, action: 'upsert-subtask', idempotencyKey: `${action.idempotencyKey}:${String(plan.number)}` };
    const ref = await externalWrite(ctx, event, () => ctx.ports.tracker.upsertSubTask(action.storyKey, input));
    await mkdir(ctx.paths.subTaskDir(action.storyKey, ref.key), { recursive: true });
    await ctx.update(action.storyKey, (record) => {
      savePart(record, plan, ref.key);
    });
  }
  await linkSpecDependencies(ctx, action, user);
  if (action.handle !== undefined && action.handle.length > 0) {
    await ctx.update(action.storyKey, (record) => {
      addHandled(record, action.handle);
    });
  }
}

/** Gives a failure to the Team Lead. */
export function reportFailure(ctx: ExecContext, action: ReportFailureAction): Promise<void> {
  ctx.services.failures.report(action.failure);
  const { kind: errorKind, ...rest } = action.failure;
  return ctx.runLog(action.failure.storyKey).append({ ...rest, kind: 'failure', errorKind });
}
