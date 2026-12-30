import { join } from 'node:path';
import { errorMessage } from '@railhand/core-api';
import type { PartRecord, StoryRecord } from '@railhand/core-api';
import { atomicWrite } from '../platform/files.ts';
import { createCheckout } from '../work/checkouts.ts';
import type { AttachPlanAction, CloseSubtaskAction, CreateCheckoutAction, PartPatch, RemoveCheckoutAction, SetDependenciesAction, SetPartStateAction, StopRunsAction, UpdateDeliveryAction, WritePlanFilesAction } from '../workflow/actions.ts';
import { checkedSlug } from '../workflow/spec-docs.ts';
import { checkoutsOf, releaseCheckoutOf } from './checkout-folder.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { readPlanFiles, saveDelivery } from './delivery.ts';
import { gitContext } from './git.ts';
import { takeRemoteCommits } from './part-branch.ts';
import { findPart, partEnv } from './part-env.ts';
import type { PartEnv } from './part-env.ts';
import { addHandled, clearUsedRequest, statusWritten } from './record-actions.ts';
import { readSpec, readSpecLinks } from './spec-files.ts';
import { planSubTaskOf, subTaskInput } from './subtask-input.ts';
import { subTaskKeyOf } from '../workflow/ids.ts';
import { markStatusChange, statusMark } from '../workflow/status-sync.ts';

/** The record of a part and the folder of its sub-task. It needs no code host. */
async function partFolder(ctx: ExecContext, storyKey: string, partNumber: number): Promise<{ record: StoryRecord; part: PartRecord; subTaskKey: string; dir: string }> {
  const record = await ctx.load(storyKey);
  const part = findPart(record, partNumber);
  const subTaskKey = subTaskKeyOf(storyKey, part);
  return { record, part, subTaskKey, dir: ctx.paths.subTaskDir(storyKey, subTaskKey) };
}

/** Applies the changes of a patch to a part record. */
export function applyPartPatch(part: PartRecord, patch: PartPatch | undefined): void {
  if (patch === undefined) return;
  if (patch.counters !== undefined) Object.assign(part.counters, patch.counters);
  if (patch.branch !== undefined) part.branch = patch.branch;
  if (patch.planVersion !== undefined) part.planVersion = patch.planVersion;
  if (patch.specHash !== undefined) part.specHash = patch.specHash;
  if (patch.dependsOn !== undefined) part.dependsOn = [...patch.dependsOn];
}

/** The link to the pull request goes to the sub-task when the part waits for a review (AC-314.1). */
async function writePrLink(ctx: ExecContext, record: StoryRecord, part: PartRecord): Promise<void> {
  if (part.pr === undefined) return;
  const storyDir = ctx.paths.storyDir(record.key);
  const specPart = (await readSpec(storyDir))?.parts.find((entry) => entry.number === part.number);
  const link = (await readSpecLinks(storyDir))?.parts.find((entry) => entry.number === part.number)?.link;
  const input = subTaskInput(planSubTaskOf(part, specPart), link, { state: part.state, ...(part.branch === undefined ? {} : { branch: part.branch }), pr: part.pr });
  await externalWrite(ctx, { storyKey: record.key, user: record.owner, tool: 'tracker', target: part.subTaskKey ?? '', action: 'link-pull-request' }, () => ctx.ports.tracker.upsertSubTask(record.key, input));
}

/** Saves the new state of a part, with the marks of the status write that comes next. */
async function savePartState(ctx: ExecContext, action: SetPartStateAction): Promise<void> {
  const time = ctx.clock.now().toISOString();
  ctx.openStatus.add(action.storyKey);
  await ctx.update(action.storyKey, (record) => {
    const part = findPart(record, action.part);
    const blocks = part.state !== action.to && action.to === 'BLOCKED';
    part.state = action.to;
    if (action.stateBefore === undefined) delete part.stateBefore;
    else part.stateBefore = action.stateBefore;
    applyPartPatch(part, action.patch);
    addHandled(record, action.handle);
    // A resume of a part answers the request too (AC-317.3). A request that stays would resume the part again after each block.
    markStatusChange(record, part.subTaskKey, { usesRequest: action.reason === 'resume', blocks, time });
  });
}

/** Sets the status of the sub-task. A part that waits for a review gets the link of its pull request in the sub-task too. */
async function writePartStatus(ctx: ExecContext, action: SetPartStateAction, record: StoryRecord, part: PartRecord, subTaskKey: string): Promise<void> {
  const to = part.state;
  const event = { storyKey: action.storyKey, user: record.owner, tool: 'tracker', target: subTaskKey, action: `set-status ${to}`, idempotencyKey: action.idempotencyKey };
  const expected = await externalWrite(ctx, event, () => ctx.ports.tracker.setStatus(subTaskKey, to));
  await ctx.update(action.storyKey, (current) => {
    findPart(current, action.part).expected = expected;
  });
  if (to === 'PR_REVIEW' || to === 'HUMAN_REVIEW') await writePrLink(ctx, record, part);
  await statusWritten(ctx, action.storyKey, subTaskKey);
}

/**
 * Changes the state of a part. The new state is saved first, then the status of the sub-task is set, then the status is saved (principle 4).
 * When a write of the tracker fails, `decide` gives this action again with `sync`, which only writes the status of the part.
 */
export async function setPartState(ctx: ExecContext, action: SetPartStateAction): Promise<void> {
  if (action.sync !== true) await savePartState(ctx, action);
  const record = await ctx.load(action.storyKey);
  const part = findPart(record, action.part);
  const subTaskKey = part.subTaskKey;
  if (action.sync === true && !record.due.some((entry) => entry.unit === statusMark(subTaskKeyOf(action.storyKey, part)))) return;
  if (subTaskKey !== undefined) await writePartStatus(ctx, action, record, part, subTaskKey);
  await ctx.runLog(action.storyKey).append({ kind: action.sync === true ? 'status-sync' : 'part-state', storyKey: action.storyKey, part: action.part, to: part.state, reason: action.reason });
  await clearUsedRequest(ctx, action.storyKey);
}

/** Writes `plan.md` and `tasks.json` of the part (AC-309.1). */
export async function writePlanFiles(ctx: ExecContext, action: WritePlanFilesAction): Promise<void> {
  const env = await partFolder(ctx, action.storyKey, action.part);
  await atomicWrite(join(env.dir, 'plan.md'), action.plan.plan);
  await atomicWrite(join(env.dir, 'tasks.json'), JSON.stringify(action.plan.tasks, null, 2));
}

/** Attaches `spec-NN-<slug>.md`, `plan-NN-<slug>-vV.md` and `tasks-NN-<slug>-vV.json` to the sub-task (AC-309.4). */
export async function attachPlan(ctx: ExecContext, action: AttachPlanAction): Promise<void> {
  const env = await partFolder(ctx, action.storyKey, action.part);
  const files = await readPlanFiles(env.dir);
  const specPart = (await readSpec(ctx.paths.storyDir(action.storyKey)))?.parts.find((entry) => entry.number === action.part);
  if (files === undefined || specPart === undefined) return;
  const name = `${String(action.part).padStart(2, '0')}-${checkedSlug(env.part.slug)}`;
  const version = `v${String(action.version)}`;
  const attachments = [
    { name: `spec-${name}.md`, content: specPart.content, mimeType: 'text/markdown' },
    { name: `plan-${name}-${version}.md`, content: files.plan, mimeType: 'text/markdown' },
    { name: `tasks-${name}-${version}.json`, content: files.tasks, mimeType: 'application/json' },
  ];
  const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'tracker', target: env.subTaskKey, action: 'attach-plan', idempotencyKey: action.idempotencyKey };
  await externalWrite(ctx, event, () => ctx.ports.tracker.attach(env.subTaskKey, attachments));
}

/**
 * Saves the "blocked by" links (AC-308.1). The part records get the new numbers in `dependsOn`, and the tracker gets the links
 * of each changed sub-task. Nothing is removed (AC-308.3): the tracker keeps the links of people, and a link of the record is never dropped.
 */
export async function setDependencies(ctx: ExecContext, action: SetDependenciesAction): Promise<void> {
  if ((await ctx.load(action.storyKey)).handled.commentIds.includes(action.idempotencyKey)) return;
  const saved = await ctx.update(action.storyKey, (record) => {
    for (const edge of action.edges) {
      const part = record.parts.find((entry) => entry.number === edge.to);
      if (part !== undefined && !part.dependsOn.includes(edge.from)) part.dependsOn = [...part.dependsOn, edge.from].sort((a, b) => a - b);
    }
  });
  for (const number of new Set(action.edges.map((edge) => edge.to))) {
    const part = saved.parts.find((entry) => entry.number === number);
    const subTaskKey = part?.subTaskKey;
    if (part === undefined || subTaskKey === undefined) continue;
    const keys = part.dependsOn.flatMap((from) => saved.parts.find((entry) => entry.number === from)?.subTaskKey ?? []);
    if (keys.length === 0) continue;
    const event = { storyKey: action.storyKey, user: saved.owner, tool: 'tracker', target: subTaskKey, action: 'set-blocked-by', idempotencyKey: `${action.idempotencyKey}:${String(number)}` };
    await externalWrite(ctx, event, () => ctx.ports.tracker.setBlockedBy(subTaskKey, keys));
  }
  await ctx.update(action.storyKey, (record) => {
    addHandled(record, [action.idempotencyKey]);
  });
}

/** Closes the sub-task of a part that the spec no longer has, and marks the part as removed. The sub-task is never deleted (AC-307.3). */
export async function closeSubtask(ctx: ExecContext, action: CloseSubtaskAction): Promise<void> {
  const env = await partFolder(ctx, action.storyKey, action.part);
  const event = { storyKey: action.storyKey, user: env.record.owner, tool: 'tracker', target: env.subTaskKey, action: 'close-subtask', idempotencyKey: action.idempotencyKey };
  await externalWrite(ctx, event, () => ctx.ports.tracker.closeSubTask(env.subTaskKey));
  // The sub-task is closed now, so an open status write of the part must not run any more.
  await statusWritten(ctx, action.storyKey, env.subTaskKey, (record) => {
    findPart(record, action.part).removed = true;
  });
}

/**
 * Makes the checkout of a part on a new branch from the default branch, or from the pushed branch of the part (AC-310.2).
 * An existing checkout stays. From the pushed branch it first gets the new commits of the remote (AC-316.7).
 */
export async function makeCheckout(ctx: ExecContext, action: CreateCheckoutAction): Promise<void> {
  const env = await partEnv(ctx, action.storyKey, action.part);
  const info = await env.host.repoInfo(env.repo);
  const gitEnv = await env.host.gitAuthEnv(env.repo);
  const branch = env.part.branch ?? `ai/${env.subTaskKey}-${checkedSlug(env.part.slug)}`.toLowerCase();
  const pushed = action.from === 'branch';
  const result = await createCheckout({
    workDir: ctx.options.workDir,
    ...checkoutsOf(ctx.options),
    subTaskKey: env.subTaskKey,
    sourceUrl: info.cloneUrl,
    baseBranch: pushed ? branch : info.defaultBranch,
    ...(pushed ? {} : { branch }),
    env: gitEnv,
  });
  if (pushed && !result.created) await takeRemoteCommits(gitContext(ctx, result.dir, gitEnv), branch, env.subTaskDir);
  await ctx.runLog(action.storyKey).append({ kind: 'checkout', storyKey: action.storyKey, part: action.part, created: result.created });
  if (ctx.options.announceCheckouts === true) await announceCheckout(ctx, env, branch, result.dir);
}

/**
 * Tells the tracker where the code of a part is, so the story folder links to the checkout (AC-803.8). The key is saved in the record
 * after the post, so a repeat makes no call. A tracker that fails never fails the checkout: the next `create-checkout` tries again.
 */
async function announceCheckout(ctx: ExecContext, env: PartEnv, branch: string, dir: string): Promise<void> {
  const marker = `railhand:${env.subTaskKey}:checkout`;
  if (env.record.handled.commentIds.includes(marker)) return;
  const body = `# Working copy of ${env.subTaskKey}\n\n- Folder: \`${dir}\`\n- Repository: \`${env.repository}\`\n- Branch: \`${branch}\`\n`;
  const event = { storyKey: env.record.key, user: 'orchestrator', tool: 'tracker', target: env.record.key, action: 'post-message', idempotencyKey: marker };
  try {
    await externalWrite(ctx, event, () => ctx.ports.tracker.postMessage(env.record.key, { marker, body }));
  } catch (error) {
    ctx.options.logger?.warn('The folder of the checkout could not be posted to the tracker', { storyKey: env.record.key, error: errorMessage(error) });
    return;
  }
  await ctx.update(env.record.key, (record) => {
    addHandled(record, [marker]);
  });
}

/** Removes the checkout only when `git status` is clean and the branch is on the remote (AC-803.3). */
export async function removeCheckout(ctx: ExecContext, action: RemoveCheckoutAction): Promise<void> {
  const env = await partFolder(ctx, action.storyKey, action.part);
  const result = await releaseCheckoutOf(ctx, env.subTaskKey, env.part.branch);
  await ctx.runLog(action.storyKey).append({ kind: 'checkout-release', storyKey: action.storyKey, part: action.part, removed: result.removed, ...(result.reason === undefined ? {} : { reason: result.reason }) });
}

/** Changes the saved delivery facts of a part. */
export async function updateDelivery(ctx: ExecContext, action: UpdateDeliveryAction): Promise<void> {
  const env = await partFolder(ctx, action.storyKey, action.part);
  await saveDelivery(env.dir, (old) => {
    const next = { ...old };
    if (action.patch.pendingThread === null) delete next.pendingThread;
    else if (action.patch.pendingThread !== undefined) next.pendingThread = action.patch.pendingThread;
    if (action.patch.needsHumanThreads === null) delete next.needsHumanThreads;
    else if (action.patch.needsHumanThreads !== undefined) next.needsHumanThreads = [...new Set([...(old.needsHumanThreads ?? []), ...action.patch.needsHumanThreads])];
    if (action.patch.warnings !== undefined) next.warnings = [...new Set([...(old.warnings ?? []), ...action.patch.warnings])];
    if (action.patch.waitSince !== undefined) next.waitSince = action.patch.waitSince;
    return next;
  });
}

/** Stops the runs of the parts first, then the run of the story (AC-318.1). */
export async function stopRuns(ctx: ExecContext, action: StopRunsAction): Promise<void> {
  for (const part of action.parts) await ctx.options.stopRuns?.(action.storyKey, part);
  await ctx.options.stopRuns?.(action.storyKey);
  await ctx.runLog(action.storyKey).append({ kind: 'stop-runs', storyKey: action.storyKey, parts: action.parts });
}
