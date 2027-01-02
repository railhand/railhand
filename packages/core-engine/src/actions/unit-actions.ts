import { join } from 'node:path';
import type { RoundAnswers, StoryRecord } from '@railhand/core-api';
import type { KnowledgeResult, StepFailure } from '../engine/services.ts';
import { effectiveKind } from '../lead/failures.ts';
import type { UnitFailure, UnitInput, UnitResult } from '../runs/types.ts';
import type { PrepareKnowledgeAction, RunGatesAction, RunUnitAction } from '../workflow/actions.ts';
import { startUnitId } from '../engine/tick.ts';
import type { ExecContext } from './context.ts';
import { bookUnit } from './costs.ts';
import { dropKnowledgeAnswers, readKnowledgeAnswers } from './knowledge-answers.ts';
import { keepKnowledgeWarnings } from './knowledge-read.ts';
import { logTail } from './log-tail.ts';
import { installForAgent } from './part-install.ts';
import { saveGateOutcome, saveOutcome } from './outcomes.ts';
import { buildReviewUnitInput, isReviewUnit } from './review-units.ts';
import { findPart } from './part-env.ts';
import { buildPartUnitInput } from './part-inputs.ts';
import { watchRelated } from './related-watch.ts';
import { buildUnitInput, readKnowledge } from './unit-inputs.ts';

/** The state of the part of the unit, or of the story (AC-704.2). */
function stateOf(record: StoryRecord, partNumber: number | undefined): string {
  return (partNumber === undefined ? undefined : record.parts.find((part) => part.number === partNumber)?.state) ?? record.state;
}

/** The failure record for the Team Lead from a failed unit. It has the state of the part, the kind and system of the error and the tail of the agent log. */
export async function unitFailure(record: StoryRecord, action: RunUnitAction, result: UnitFailure, time: Date, maxLogLines?: number): Promise<StepFailure> {
  const logExcerpt = await logTail(join(result.runDir, 'agent.log'), maxLogLines);
  const failure: StepFailure = {
    storyKey: record.key,
    unitId: result.unitId,
    step: action.promptId,
    state: stateOf(record, action.partNumber),
    kind: result.error.kind,
    message: result.error.message,
    outcome: result.outcome,
    runDir: result.runDir,
    system: result.error.system,
    ...(logExcerpt === '' ? {} : { logExcerpt }),
    time: time.toISOString(),
  };
  if (action.partNumber !== undefined) failure.partNumber = action.partNumber;
  if (result.error.httpStatus !== undefined) failure.httpStatus = result.error.httpStatus;
  if (result.error.retryAfterMs !== undefined) failure.retryAfterMs = result.error.retryAfterMs;
  return failure;
}

/** Runs the unit and reports a related repository of the user that is changed after it (AC-808.19). */
async function runWatched(ctx: ExecContext, action: RunUnitAction, input: UnitInput): Promise<UnitResult> {
  const changed = await watchRelated(input.localRelated ?? []);
  const result = await ctx.services.units.run(input);
  for (const path of await changed()) {
    ctx.options.logger?.warn('A related repository changed during an agent run. Check it', { storyKey: action.storyKey, path });
    await ctx.runLog(action.storyKey).append({ kind: 'related-repository-changed', storyKey: action.storyKey, path, promptId: action.promptId });
  }
  return result;
}

/**
 * Runs one agent unit and keeps the outcome in the story folder (workflow section 4.1).
 * A failed unit is given to the Team Lead and its outcome stays until the Team Lead uses it.
 * The cost and the counter of the action are saved after the outcome.
 */
export async function runUnit(ctx: ExecContext, action: RunUnitAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  const input = isReviewUnit(action)
    ? await buildReviewUnitInput(ctx, record, action)
    : action.partNumber === undefined
      ? await buildUnitInput(ctx, record, action)
      : await buildPartUnitInput(ctx, record, { ...action, partNumber: action.partNumber });
  await installForAgent(ctx, record, action);
  const result = await runWatched(ctx, action, input);
  const storyDir = ctx.paths.storyDir(action.storyKey);
  const now = ctx.clock.now();
  const base = { id: result.unitId, promptId: action.promptId, round: action.round, ...(action.partNumber === undefined ? {} : { partNumber: action.partNumber }), ...(action.ref === undefined ? {} : { ref: action.ref }) };
  let counted = true;
  if (result.ok) {
    const session = result.sessionId === undefined ? {} : { sessionId: result.sessionId };
    await saveOutcome(storyDir, { ...base, step: 'unit', ok: true, result: result.result, runDir: result.runDir, costUsd: result.costUsd, ...session }, now);
  } else {
    const failure = await unitFailure(record, action, result, now, ctx.options.lead?.cfg.maxLogLines);
    ctx.services.failures.report(failure);
    await saveOutcome(storyDir, { ...base, step: 'unit', ok: false, failure }, now);
    // A transient outage must not use up the rounds (AC-702.1). A failed agent run is a round of its loop (AC-702.4).
    counted = effectiveKind(failure) !== 'transient';
  }
  await bookUnit(ctx, action.storyKey, (current) => {
    current.costUsd = (current.costUsd ?? 0) + result.costUsd;
    if (!counted) return;
    // A unit that has no counter of its own counts in the loop of its part (`gateRounds`) or of its story (`specFixRounds`) when it fails.
    const story = action.increments ?? (result.ok || action.partNumber !== undefined ? undefined : 'specFixRounds');
    if (story !== undefined) current.counters[story] += 1;
    const partCounter = action.partCounter ?? (result.ok ? undefined : 'gateRounds');
    if (action.partNumber !== undefined && partCounter !== undefined) findPart(current, action.partNumber).counters[partCounter] += 1;
  });
  await ctx.runLog(action.storyKey).append({ kind: 'unit-end', storyKey: action.storyKey, unit: result.unitId, ok: result.ok, costUsd: result.costUsd });
}

async function knowledgeOf(ctx: ExecContext, record: StoryRecord, action: PrepareKnowledgeAction, answers: RoundAnswers | undefined, signal: AbortSignal | undefined): Promise<KnowledgeResult> {
  const { knowledge } = ctx.services;
  if (answers !== undefined) {
    const answer = await knowledge.answer(action.repository, record, answers, { id: record.owner, name: record.owner });
    if (answer.status === 'needs-approval') return answer;
    if (answer.status === 'invalid') return { status: 'blocked', reason: answer.reason };
  }
  return knowledge.prepare(action.repository, record, signal === undefined ? {} : { signal });
}

/**
 * Runs the knowledge step (FR-501). With an approval answer of a person it first gives the answer to the service (FR-512).
 * The result is kept as an outcome. The workflow posts an approval round and handles `blocked`.
 * The step runs as a unit, so a stop of the process, the kill switch and `cancel` abort its signal. Then it saves no outcome and
 * keeps the answers of the person, so `decide` runs the step again.
 */
export async function prepareKnowledge(ctx: ExecContext, action: PrepareKnowledgeAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  const storyDir = ctx.paths.storyDir(action.storyKey);
  // The answers can be in the action, or in the file that the tick kept before a kill (NFR-04).
  const signal = ctx.options.signalOf?.(startUnitId(action));
  const result = await knowledgeOf(ctx, record, action, action.answers ?? (await readKnowledgeAnswers(storyDir)), signal);
  if (signal?.aborted === true) return;
  const id = `${action.storyKey}:knowledge:${String(action.round)}`;
  await saveOutcome(storyDir, { id, step: 'knowledge', ok: true, promptId: 'knowledge', round: action.round, result }, ctx.clock.now());
  await dropKnowledgeAnswers(storyDir);
  const warnings = result.status === 'ready' ? (result.warnings ?? []) : [];
  await keepKnowledgeWarnings(storyDir, warnings);
  await ctx.runLog(action.storyKey).append({ kind: 'knowledge', storyKey: action.storyKey, status: result.status, ...(warnings.length === 0 ? {} : { warnings }) });
}

/**
 * Runs Gate 1 (FR-402). A gate with the status `ERROR` is a tool failure of kind `transient`. It goes to the Team Lead
 * and never to a fix agent (AC-401.3). A stop of the run saves nothing, so the gate runs again later.
 */
export async function runGates(ctx: ExecContext, action: RunGatesAction): Promise<void> {
  const record = await ctx.load(action.storyKey);
  const storyDir = ctx.paths.storyDir(action.storyKey);
  const signal = ctx.options.signalOf?.(startUnitId(action));
  const reports = await ctx.services.gates.run({
    ...(signal === undefined ? {} : { signal }),
    gate: action.gate,
    storyKey: action.storyKey,
    storyKind: record.kind,
    round: action.round,
    baseDir: storyDir,
    ...(record.repository === undefined ? {} : { repository: record.repository }),
    spec: action.spec,
    ...(record.repository === undefined ? {} : { repoKnowledge: (await readKnowledge(ctx, record)).repoKnowledge }),
    decisions: action.spec.clarifications ?? '',
    sections: action.sections,
    vagueWords: action.vagueWords,
  });
  if (signal?.aborted === true) return;
  const id = `${action.storyKey}:gate-${String(action.gate)}:${String(action.round)}`;
  await saveGateOutcome(ctx, { id, promptId: `gate-${String(action.gate)}`, round: action.round, step: 'gates', ok: true, results: reports }, reports, { storyKey: action.storyKey, state: record.state });
  await ctx.runLog(action.storyKey).append({ kind: 'gates', storyKey: action.storyKey, gate: action.gate, statuses: reports.map((report) => report.status) });
}
