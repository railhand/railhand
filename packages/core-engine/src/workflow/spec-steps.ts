import { SpecSchema, assertNever } from '@railhand/core-api';
import type { Spec } from '@railhand/core-api';
import { repeated } from '../gates/repeated.ts';
import type { Action } from './actions.ts';
import { marker } from './ids.ts';
import { knowledgeStep } from './knowledge-step.ts';
import { commentsText, findingsText, specMarkdown, toSpecFiles } from './spec-docs.ts';
import { planSubTasks } from './subtask-plan.ts';
import { askRound, block, blockAtRoundLimit, lastOutcome, notify, pendingIds, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';
import type { GatesDone, UnitDone } from './types.ts';

const WRITE = 'write-spec';
const FIX = 'fix-spec';

function isSpecResult(outcome: UnitDone): boolean {
  return outcome.promptId === WRITE || outcome.promptId === FIX;
}

function newestSpec(ctx: StepContext): Spec | undefined {
  const done = [...ctx.obs.outcomes].reverse().find((outcome): outcome is UnitDone => outcome.step === 'unit' && outcome.ok && isSpecResult(outcome));
  const parsed = done === undefined ? undefined : SpecSchema.safeParse(done.result);
  return parsed?.success === true ? parsed.data : undefined;
}

function runFix(ctx: StepContext, variables: Record<string, string>, counted: boolean): Action {
  const round = (ctx.obs.rounds[FIX] ?? 0) + 1;
  return { kind: 'run-unit', storyKey: ctx.record.key, promptId: FIX, round, variables, ...(counted ? { increments: 'specFixRounds' as const } : {}) };
}

/** The mandatory sections of the story kind: `Symptom` and so on for a bug (AC-319.1). */
function sectionsOf(ctx: StepContext): string[] {
  const { sections } = ctx.cfg.gates.spec;
  return ctx.record.kind === 'bug' ? sections.bug : sections.feature;
}

/** A spec result: questions go to a round, a clean spec is written and goes to Gate 1 (AC-305.1). */
function afterSpecResult(ctx: StepContext, outcome: UnitDone): Action[] {
  const parsed = SpecSchema.safeParse(outcome.result);
  if (!parsed.success) return [{ kind: 'log', storyKey: ctx.record.key, event: 'invalid-result', details: { unit: outcome.id, issues: parsed.error.issues.length } }];
  const spec = parsed.data;
  if (spec.questions.length > 0) return askRound(ctx, { kind: 'questions', questions: spec.questions, handle: pendingIds(ctx.obs) });
  const round = (ctx.obs.rounds['gate-1'] ?? 0) + 1;
  return [
    { kind: 'write-spec-files', storyKey: ctx.record.key, spec },
    { kind: 'run-gates', storyKey: ctx.record.key, gate: 1, round, spec: toSpecFiles(spec, ctx.obs.decisionsText), sections: sectionsOf(ctx), vagueWords: ctx.cfg.gates.spec.vagueWords },
  ];
}

/** Gate 1 passed: publish the spec and wait for a person (AC-305.3, AC-306.1, AC-306.3). */
function publish(ctx: StepContext, gates: GatesDone, spec: Spec): Action[] {
  const { record } = ctx;
  const n = gates.round;
  const files = toSpecFiles(spec, ctx.obs.decisionsText);
  const text = { title: `Spec of ${record.key} is ready for review`, action: 'Review the spec, then approve it or request changes', whereRef: 'spec-root' as const };
  const publishAction: Action = { kind: 'publish-spec', storyKey: record.key, spec: files, patch: { counters: { specFixRounds: 0 } }, idempotencyKey: marker(record.key, 'publish', n) };
  const announce = notify(ctx, 'spec-review', marker(record.key, 'spec-review', n), text);
  if (record.state === 'SPEC_DRAFTING') return [publishAction, announce, setState(ctx, 'SPEC_REVIEW', 'Gate 1 passed', { handle: pendingIds(ctx.obs) })];
  const again: Action = { kind: 'start-new-review', storyKey: record.key, idempotencyKey: marker(record.key, 'review', n) };
  return [publishAction, again, announce, { kind: 'update-record', storyKey: record.key, handle: pendingIds(ctx.obs) }];
}

/** The result of Gate 1: publish, or fix at most `limits.maxFixRounds` times, then block (AC-305.2). */
function afterGates(ctx: StepContext, gates: GatesDone): Action[] {
  const failed = gates.results.filter((report) => report.status === 'FAILED');
  const spec = newestSpec(ctx);
  if (spec === undefined) return [];
  if (failed.length === 0) return publish(ctx, gates, spec);
  const { counters } = ctx.record;
  if (counters.specFixRounds >= ctx.cfg.limits.maxFixRounds) {
    return blockAtRoundLimit(ctx, counters.specFixRounds, ctx.cfg.limits.maxFixRounds, `Gate 1 failed after ${String(counters.specFixRounds)} fix rounds. Limit: ${String(ctx.cfg.limits.maxFixRounds)}.`);
  }
  return [runFix(ctx, { spec: specMarkdown(spec), findings: findingsText(failed.flatMap((report) => report.findings)) }, true)];
}

/** What is still open for the spec: a result to check, or a gate result to use. Returns `undefined` when nothing is open. */
function specPipeline(ctx: StepContext): Action[] | undefined {
  const last = lastOutcome(ctx.obs);
  if (last === undefined) return undefined;
  if (!last.ok) return [];
  if (last.step === 'unit' && isSpecResult(last)) return afterSpecResult(ctx, last);
  if (last.step === 'gates') return afterGates(ctx, last);
  return undefined;
}

/** The rule of the state `SPEC_DRAFTING` (FR-305). */
export function decideSpecDrafting(ctx: StepContext): Action[] {
  const knowledge = knowledgeStep(ctx, true);
  if (!knowledge.ready) return knowledge.actions;
  const open = specPipeline(ctx);
  if (open !== undefined) return open;
  const round = (ctx.obs.rounds[WRITE] ?? 0) + 1;
  return [...knowledge.actions, { kind: 'run-unit', storyKey: ctx.record.key, promptId: WRITE, round }];
}

/**
 * The approved spec: new parts are created, changed parts go back to planning, removed parts are closed (FR-307, AC-317.2).
 * A spec without parts, or with a part number that is used twice, blocks the story (AC-306.4, AC-307.42).
 */
function approve(ctx: StepContext): Action[] {
  const { record, obs } = ctx;
  if (obs.spec === undefined) return [];
  if (obs.spec.parts.length === 0) return block(ctx, 'The approved spec has no parts, so no sub-task can be made.');
  // Gate 1 refuses such a spec, but `spec.json` can still have it: a fix that never passed the gate, or an edit by a person.
  const twice = repeated(obs.spec.parts.map((part) => part.number));
  if (twice.length > 0) {
    return block(ctx, `The spec has more than one part with the number ${twice.join(', ')}, so no sub-task is changed. Give each part its own number in the file spec/spec.json, then resume.`);
  }
  const changes = planSubTasks(obs.spec, record.parts);
  const changed = new Set(changes.upsert.filter((plan) => plan.changed === true).map((plan) => plan.number));
  const handle = obs.outcomes.filter((outcome) => outcome.partNumber !== undefined && changed.has(outcome.partNumber)).map((outcome) => outcome.id);
  const version = record.parts.length === 0 ? 1 : record.history.length;
  const actions: Action[] = [];
  if (changes.upsert.length > 0) actions.push({ kind: 'upsert-subtasks', storyKey: record.key, parts: changes.upsert, handle, idempotencyKey: marker(record.key, 'subtasks', version) });
  for (const part of changes.close) actions.push({ kind: 'close-subtask', storyKey: record.key, part, idempotencyKey: marker(record.key, `close-${String(part).padStart(2, '0')}`, version) });
  return [...actions, setState(ctx, 'PLANNING', 'spec approved, sub-tasks created', { handle: pendingIds(obs) })];
}

/** The rule of the state `SPEC_REVIEW`: comments alone change nothing, the decision of a person does (FR-306). */
export function decideSpecReview(ctx: StepContext): Action[] {
  const open = specPipeline(ctx);
  if (open !== undefined) return open;
  const { review, spec } = ctx.obs;
  if (review === undefined) return [];
  switch (review.decision) {
    case 'pending':
      return [];
    case 'changes-requested':
      return spec === undefined ? [] : [runFix(ctx, { spec: specMarkdown(spec), findings: commentsText(review.comments) }, false)];
    case 'approved':
      return approve(ctx);
    default:
      return assertNever(review.decision);
  }
}
