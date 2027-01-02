import { join } from 'node:path';
import { errorMessage, formatRepoRef } from '@railhand/core-api';
import type { StartRequest, StoryRecord } from '@railhand/core-api';
import { closeRecordsOfEnd, openFailureRecord, updateFailureRecord } from '../lead/records.ts';
import type { Failure } from '../lead/types.ts';
import { readRunLog } from '../log/run-log.ts';
import { atomicWrite } from '../platform/files.ts';
import type { AcceptStartAction, DecisionEntry, LogAction, RecordDecisionsAction, RecordLimitAction, RecordPatch, ScheduleAction, SetStateAction, UpdateRecordAction } from '../workflow/actions.ts';
import { hasOpenStatus, markRequestCleared, REVIEW_AGAIN, markStatusChange, markStatusWritten, statusMark, usedRequestMark } from '../workflow/status-sync.ts';
import { externalWrite } from './context.ts';
import type { ExecContext } from './context.ts';
import { readTextOr } from './json-file.ts';

/** The first record of a story (AC-302.1). */
export function newStoryRecord(key: string, request: StartRequest, owner: string, now: Date): StoryRecord {
  const time = now.toISOString();
  return {
    schemaVersion: 1,
    revision: 0,
    key,
    kind: request.kind,
    state: 'ANALYZING',
    owner,
    priority: request.priority,
    ...(request.repository === undefined ? {} : { repository: request.repository }),
    ...(request.pullRequestUrl === undefined ? {} : { pullRequestUrl: request.pullRequestUrl }),
    counters: { refinementRounds: 0, specFixRounds: 0, adviceCalls: 0, restarts: {}, transientRetries: {} },
    expected: { status: 'ANALYZING' },
    knowledgeVersions: {},
    handled: { commentIds: [], fileHashes: {} },
    due: [],
    decisions: [],
    history: [{ time, to: 'ANALYZING', reason: 'start' }],
    parts: [],
  };
}

/**
 * Adds IDs to `handled.commentIds` once. A question round marker that is new also counts in `counters.refinementRounds`,
 * so a repeated save never counts a round twice. Approval rounds are not counted (AC-303.5).
 */
export function addHandled(record: StoryRecord, ids: readonly string[] | undefined): void {
  const prefix = `railhand:${record.key}:round-`;
  for (const id of ids ?? []) {
    if (record.handled.commentIds.includes(id)) continue;
    record.handled.commentIds.push(id);
    if (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length))) record.counters.refinementRounds += 1;
  }
}

/** Applies the changes of a patch to a record. */
export function applyPatch(record: StoryRecord, patch: RecordPatch | undefined): void {
  if (patch === undefined) return;
  if (patch.repository !== undefined) record.repository = patch.repository;
  if (patch.kind !== undefined) record.kind = patch.kind;
  if (patch.pullRequestUrl !== undefined) record.pullRequestUrl = patch.pullRequestUrl;
  if (patch.knowledgeVersions !== undefined) record.knowledgeVersions = { ...patch.knowledgeVersions };
  if (patch.counters?.refinementRounds !== undefined) record.counters.refinementRounds = patch.counters.refinementRounds;
  if (patch.counters?.specFixRounds !== undefined) record.counters.specFixRounds = patch.counters.specFixRounds;
}

/** The repository of a start as `host:owner/name` (AC-814.2). A `pr-fix` story takes it from its pull request URL (AC-321.1). */
function startRepository(ctx: ExecContext, request: StartRequest): string | undefined {
  const found = request.kind === 'pr-fix' && request.pullRequestUrl !== undefined ? ctx.ports.codeHostOfUrl?.(request.pullRequestUrl) : undefined;
  if (found !== undefined) return formatRepoRef(found.repo);
  return request.repository === undefined ? undefined : (ctx.options.resolveRepository?.(request.repository) ?? request.repository);
}

/**
 * Takes a start request (AC-302.1): the tracker takes the file or issue and gives the key, the record is saved
 * with the repository as `host:owner/name` (AC-814.2),
 * the tracker status becomes `ANALYZING`, and the start goes to the run log. A story that already has a record is a duplicate (AC-302.2).
 */
export async function acceptStart(ctx: ExecContext, action: AcceptStartAction): Promise<void> {
  const { request } = action;
  const known = request.key === undefined ? undefined : await ctx.state.load(request.key);
  if (known !== undefined && action.takeBack === true) {
    const write = { storyKey: known.key, user: action.owner, tool: 'tracker', target: request.ref, action: 'take-back', idempotencyKey: action.idempotencyKey };
    await externalWrite(ctx, write, () => ctx.ports.tracker.acceptStart(request));
    return;
  }
  if (known !== undefined) {
    await ctx.runLog(known.key).append({ kind: 'duplicate-start', storyKey: known.key, ref: request.ref });
    return;
  }
  const key = await ctx.ports.tracker.acceptStart(request);
  const write = { storyKey: key, user: action.owner, tool: 'tracker', target: request.ref, action: 'accept-start', idempotencyKey: action.idempotencyKey };
  await ctx.logWrite({ ...write, result: 'ok' });
  const repository = startRepository(ctx, request);
  const resolved = repository === undefined ? request : { ...request, repository };
  const record = newStoryRecord(key, resolved, action.owner, ctx.clock.now());
  markStatusChange(record, key, { usesRequest: false, blocks: false, time: ctx.clock.now().toISOString() });
  ctx.openStatus.add(key);
  await ctx.state.save(record);
  await ctx.runLog(key).append({ kind: 'start', storyKey: key, owner: action.owner, title: request.title, storyKind: request.kind });
  const expected = await externalWrite(ctx, { ...write, action: 'set-status ANALYZING' }, () => ctx.ports.tracker.setStatus(key, 'ANALYZING'));
  await statusWritten(ctx, key, key, (saved) => {
    saved.expected = expected;
  });
}

/** True when the state change answers a request of a person: `refine` (the round of questions), `cancel` or `resume` (AC-317.3). */
function usesRequest(action: SetStateAction): boolean {
  return action.to === 'NEEDS_REFINEMENT' || action.to === 'CANCELLED' || action.reason === 'resume' || action.reason === REVIEW_AGAIN;
}

/** Removes the `request` of the tracker after it was used, so the next poll does not read it again. A failure is only logged. */
export async function clearTrackerRequest(ctx: ExecContext, storyKey: string): Promise<void> {
  try {
    await ctx.ports.tracker.clearRequest?.(storyKey);
  } catch (error) {
    ctx.options.logger?.warn('The request of the story could not be cleared', { storyKey, error: errorMessage(error) });
  }
}

/**
 * Records that a status is in the tracker now. `save` puts the new expected status into the record, in the same save that removes
 * the mark of the open write.
 */
export async function statusWritten(ctx: ExecContext, storyKey: string, issueKey: string, save: (record: StoryRecord) => void = () => undefined): Promise<void> {
  const record = await ctx.update(storyKey, (current) => {
    save(current);
    markStatusWritten(current, issueKey);
  });
  if (!hasOpenStatus(record)) ctx.openStatus.delete(storyKey);
}

/** Clears a used request in the tracker, when there is one (AC-317.3). Call it only after the status was written. */
export async function clearUsedRequest(ctx: ExecContext, storyKey: string): Promise<void> {
  const record = await ctx.load(storyKey);
  if (!record.due.some((entry) => entry.unit === usedRequestMark(storyKey))) return;
  await clearTrackerRequest(ctx, storyKey);
  await ctx.update(storyKey, markRequestCleared);
}

/** Saves the new state of a story, with the marks of the status write that comes next. */
async function saveState(ctx: ExecContext, action: SetStateAction): Promise<void> {
  const time = ctx.clock.now().toISOString();
  ctx.openStatus.add(action.storyKey);
  await ctx.update(action.storyKey, (record) => {
    const blocks = record.state !== action.to && (action.to === 'BLOCKED' || action.to === 'REVIEWED');
    if (record.state !== action.to) {
      record.history.push({ time, from: record.state, to: action.to, reason: action.reason });
      if (record.state === 'NEEDS_REFINEMENT') record.due = record.due.filter((entry) => !entry.unit.includes(':reminder:'));
      record.state = action.to;
    }
    if (action.stateBefore === undefined) delete record.stateBefore;
    else record.stateBefore = action.stateBefore;
    applyPatch(record, action.patch);
    addHandled(record, action.handle);
    markStatusChange(record, action.storyKey, { usesRequest: usesRequest(action), blocks, time });
  });
}

/**
 * What happens once a story is `DONE` or `CANCELLED`: its open records are closed, and the clones of the repositories that the
 * story names are deleted (AC-808.16). A clone that cannot be deleted does not stop the story.
 */
async function endStory(ctx: ExecContext, storyKey: string, to: 'DONE' | 'CANCELLED'): Promise<void> {
  await closeRecordsOfEnd(ctx.runLog(storyKey), await readRunLog(ctx.paths.runLog(storyKey)).catch(() => []), to);
  await ctx.ports.storyRepositories?.remove(storyKey).catch((error: unknown) => {
    ctx.options.logger?.warn('The clones of the related repositories of the story could not be deleted', { storyKey, error: errorMessage(error) });
  });
}

/**
 * Changes the state. The new state is saved first, then the tracker status is set, then the status is saved (principle 4).
 * When the status write fails or the process stops, the record keeps the mark of the open write, and `decide` gives this action
 * again with `sync`. A sync only writes the status of the state that the record has.
 */
export async function setState(ctx: ExecContext, action: SetStateAction): Promise<void> {
  if (action.sync !== true) await saveState(ctx, action);
  const record = await ctx.load(action.storyKey);
  if (action.sync === true && !record.due.some((entry) => entry.unit === statusMark(action.storyKey))) return;
  const to = record.state;
  const event = { storyKey: action.storyKey, user: record.owner, tool: 'tracker', target: action.storyKey, action: `set-status ${to}`, idempotencyKey: action.idempotencyKey };
  const expected = await externalWrite(ctx, event, () => ctx.ports.tracker.setStatus(action.storyKey, to));
  await statusWritten(ctx, action.storyKey, action.storyKey, (saved) => {
    saved.expected = expected;
  });
  await ctx.runLog(action.storyKey).append({ kind: action.sync === true ? 'status-sync' : 'state', storyKey: action.storyKey, to, reason: action.reason });
  await clearUsedRequest(ctx, action.storyKey);
  if (to === 'DONE' || to === 'CANCELLED') await endStory(ctx, action.storyKey, to);
}

/** Changes the record without a tracker write. */
export async function updateRecord(ctx: ExecContext, action: UpdateRecordAction): Promise<void> {
  await ctx.update(action.storyKey, (record) => {
    applyPatch(record, action.patch);
    addHandled(record, action.handle);
  });
}

/** Saves a due time. The same unit has only one due time. */
export async function schedule(ctx: ExecContext, action: ScheduleAction): Promise<void> {
  await ctx.update(action.storyKey, (record) => {
    record.due = [...record.due.filter((entry) => entry.unit !== action.unit), { unit: action.unit, time: action.time }];
  });
}

/**
 * Writes the failure record of a block at a round limit (AC-706.1). Its status is `blocked`, so it counts as a problem until a
 * `resume`. The key of the action is saved, so a repeat after a kill does not add the record again.
 */
export async function recordLimit(ctx: ExecContext, action: RecordLimitAction): Promise<void> {
  const { storyKey, partNumber, step, reason, report, idempotencyKey } = action;
  if ((await ctx.load(storyKey)).handled.commentIds.includes(idempotencyKey)) return;
  const time = ctx.clock.now().toISOString();
  const part = partNumber === undefined ? {} : { partNumber };
  const failure: Failure = { storyKey, ...part, unitId: idempotencyKey, step, state: step, kind: 'permanent', message: reason, outcome: 'limit', time };
  const log = ctx.runLog(storyKey);
  const id = await openFailureRecord(log, failure, { status: 'blocked', attempt: action.rounds, limit: action.limit, decision: 'block', what: 'limit' });
  // The second event keeps the reason and the report, like a block of the Team Lead.
  await updateFailureRecord(log, id, 'blocked', { decision: 'block', reason, report });
  await ctx.update(storyKey, (record) => {
    addHandled(record, [idempotencyKey]);
  });
}

/** Writes an event to the run log. */
export async function logEvent(ctx: ExecContext, action: LogAction): Promise<void> {
  await ctx.runLog(action.storyKey).append({ kind: action.event, storyKey: action.storyKey, ...action.details });
}

/** The text of one decision. A reader needs no other file to know what was asked and what the answer means (AC-304.2). */
function decisionBlock(entry: DecisionEntry): string {
  const lines = [`## ${entry.id}`, `Question ${entry.questionId}: ${entry.question}`];
  if (entry.context !== undefined && entry.context !== '') lines.push(`Context: ${entry.context}`);
  if (entry.options !== undefined && entry.options.length > 0) lines.push('Options:', ...entry.options.map((option) => `- ${option}`));
  lines.push(`Answer: ${entry.answer}`);
  if (entry.chosen !== undefined) lines.push(`Chosen option: ${entry.chosen}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Appends the answers of a person to `decisions.md`. An entry that is already in the file is not added again.
 * The hidden marker of the action (its `idempotencyKey`) ends the entries of one round, so a kill after the write and a repeat
 * of the action never add the same answers under new IDs (NFR-04).
 */
export async function recordDecisions(ctx: ExecContext, action: RecordDecisionsAction): Promise<void> {
  const file = join(ctx.paths.storyDir(action.storyKey), 'decisions.md');
  const old = await readTextOr(file, '');
  const seal = `<!-- ${action.idempotencyKey} -->\n`;
  if (old.includes(seal)) return;
  const fresh = action.entries.filter((entry) => !old.includes(`## ${entry.id}\n`));
  if (fresh.length === 0) return;
  const blocks = fresh.map(decisionBlock);
  const head = old === '' ? '# Decisions\n\n' : `${old.trimEnd()}\n\n`;
  await atomicWrite(file, `${head}${blocks.join('\n')}${seal}`);
  await ctx.runLog(action.storyKey).append({ kind: 'decisions', storyKey: action.storyKey, ids: fresh.map((entry) => entry.id) });
}
