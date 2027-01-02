import { isOrchError } from '@railhand/core-api';
import type { Clock, StateStore, StoryRecord } from '@railhand/core-api';
import type { ExecutorServices, StepFailure } from '../engine/services.ts';
import type { Action, ActionKind } from '../workflow/actions.ts';
import { settleCosts } from './costs.ts';
import { createContext } from './context.ts';
import type { ExecContext, ExecutorOptions, ExecutorPorts, RunLogSource } from './context.ts';
import { mask } from '../log/mask.ts';
import { failureFromError } from './failures.ts';
import { takeSlot } from './heavy-actions.ts';
import { checkHold, familyOf, holdUndecided, isTrackedAction, nextTryId, partOf, releaseTries, settleSuccess, systemOf } from './instant-failures.ts';
import { runLeadAction } from './lead-actions.ts';
import { acceptStart, logEvent, recordDecisions, recordLimit, schedule, setState, updateRecord } from './record-actions.ts';
import { writeRequirements, writeSpecFiles } from './spec-files.ts';
import { notifyPeople, postMessage, postQuestions, publishSpec, reportFailure, startNewReview, upsertSubtasks } from './tracker-actions.ts';
import { prepareKnowledge, runGates, runUnit } from './unit-actions.ts';
import { runCodeGates } from './code-gates.ts';
import { StoppedWork } from './stopped-work.ts';
import { commitPush, postPrComment, rebase, replyThread, requestBotReview, requestReviewers } from './delivery-actions.ts';
import { attachPlan, closeSubtask, makeCheckout, removeCheckout, setDependencies, setPartState, stopRuns, updateDelivery, writePlanFiles } from './part-handlers.ts';
import { openOrUpdatePr } from './pr-actions.ts';
import { createReview, reviewGates } from './review-actions.ts';
import { adoptPr } from './pr-fix-actions.ts';
import { reviewRead } from './review-read.ts';
import { killAfterWrite } from './test-hook.ts';
import { isUnitStart, startPart, startStep, startUnitId } from '../engine/tick.ts';
import type { UnitStart } from '../engine/tick.ts';
import { hasGoodOutcome, saveOutcome } from './outcomes.ts';
import type { NewOutcome } from './outcomes.ts';

type Handler<K extends ActionKind> = (ctx: ExecContext, action: Extract<Action, { kind: K }>) => Promise<void>;

/** One handler for each action kind (AC-301.2). A kind without a handler is a type error. T-07 and T-10 add their kinds with one line. */
const HANDLERS: { [K in ActionKind]: Handler<K> } = {
  'accept-start': acceptStart,
  'adopt-pr': adoptPr,
  'set-state': setState,
  'update-record': updateRecord,
  schedule,
  log: logEvent,
  'record-decisions': recordDecisions,
  'report-failure': reportFailure,
  notify: notifyPeople,
  'record-limit': recordLimit,
  lead: runLeadAction,
  'run-unit': runUnit,
  'prepare-knowledge': prepareKnowledge,
  'run-gates': runGates,
  'write-spec-files': writeSpecFiles,
  'write-requirements': writeRequirements,
  'run-code-gates': runCodeGates,
  'review-read': reviewRead,
  'review-gates': reviewGates,
  'create-review': createReview,
  'post-questions': postQuestions,
  'post-message': postMessage,
  'publish-spec': publishSpec,
  'start-new-review': startNewReview,
  'upsert-subtasks': upsertSubtasks,
  'set-part-state': setPartState,
  'write-plan-files': writePlanFiles,
  'attach-plan': attachPlan,
  'set-dependencies': setDependencies,
  'close-subtask': closeSubtask,
  'create-checkout': makeCheckout,
  'remove-checkout': removeCheckout,
  'update-delivery': updateDelivery,
  'stop-runs': stopRuns,
  'commit-push': commitPush,
  'open-or-update-pr': openOrUpdatePr,
  'request-reviewers': requestReviewers,
  'request-bot-review': requestBotReview,
  'reply-thread': replyThread,
  'post-pr-comment': postPrComment,
  rebase,
};

/** The story that an action belongs to. `accept-start` has no story key yet, so its reference is used. */
export function storyKeyOf(action: Action): string {
  return action.kind === 'accept-start' ? (action.request.key ?? action.request.ref) : action.kind === 'report-failure' ? action.failure.storyKey : action.storyKey;
}

/**
 * The unit ID, the step and the part of a failed action. An action that starts a unit has the ID of the unit, so the wait that the
 * Team Lead saves holds the unit when it is ready again, and each new try is a new failure (AC-702.1, AC-702.5).
 * Another action that is an external write gets the ID of its try, `<story>[-<part>]:<kind>:<try>`. The executor does not run it
 * again before the saved wait is over, so the Team Lead counts each failed try (AC-702.1).
 */
function stepOf(action: Action, key: string, record: StoryRecord | undefined): { unitId: string; step: string; partNumber?: number } {
  if (!isUnitStart(action)) {
    const part = partOf(action);
    const unitId = isTrackedAction(action) ? nextTryId(record, familyOf(key, action)) : `${key}:${action.kind}`;
    return { unitId, step: action.kind, ...(part === undefined ? {} : { partNumber: part }) };
  }
  const part = startPart(action);
  return { unitId: startUnitId(action), step: startStep(action), ...(part === undefined ? {} : { partNumber: part }) };
}

/**
 * The failed outcome of a unit start that threw before it saved an outcome (for example the code host was not reachable in the
 * knowledge step). Like the failed outcome of an agent unit, it stays until the Team Lead uses it. Then the next try has the next
 * round and a new unit ID, so each failure is decided and counted on its own (AC-702.1, AC-706.1).
 */
function failedOutcome(action: UnitStart, failure: StepFailure): NewOutcome {
  const step = action.kind === 'run-unit' ? 'unit' : action.kind === 'prepare-knowledge' ? 'knowledge' : 'gates';
  return { id: failure.unitId, step, ok: false, promptId: failure.step, round: action.round, failure, ...(failure.partNumber === undefined ? {} : { partNumber: failure.partNumber }) };
}

/**
 * Units need a code host by the name `code-host`. So an error of a code host module or of `git` in a unit, for example in the
 * knowledge step, gets this name, and the breaker and a 429 wait hold these units too (AC-702.7, AC-703.6).
 */
function codeHostRole(error: unknown, modules: readonly string[]): string | undefined {
  return isOrchError(error) && (error.system === 'git' || modules.includes(error.system)) ? 'code-host' : undefined;
}

/** What `execute` did. */
export interface ExecutionReport {
  /** The number of actions that ran (or were printed in a dry run). */
  executed: number;
  /** The number of actions that did not run: they wait, or an earlier action stopped their part or their story. */
  skipped: number;
  /** The keys of the stories where an action failed or waits. A failure went to the Team Lead. */
  failedStories: string[];
  /** The parts and stories that these actions stop. Their units do not start in this tick. */
  stopped: StoppedWork;
}

/** Notes an action that failed or waits. */
function stop(report: ExecutionReport, storyKey: string, action: Action): void {
  report.stopped.add(storyKey, action);
  if (!report.failedStories.includes(storyKey)) report.failedStories.push(storyKey);
}

/**
 * Runs the actions of `decide` (FR-301, architecture section 6). Each kind has one entry in `HANDLERS`, so `tsc` reports
 * a kind without a handler. The executor saves the state before and after each external write and writes the run log (NFR-06).
 * An action that fails gives a failure to the Team Lead. It stops the later actions of its part, or of the whole story for an action
 * of the story. Other parts and stories continue (AC-702.6, AC-702.9 to AC-702.11).
 * With `dryRun` it prints each action as one JSON line and calls no write method of a port (AC-301.3).
 */
export class ActionExecutor {
  private readonly ctx: ExecContext;

  constructor(ports: ExecutorPorts, services: ExecutorServices, state: StateStore, runLog: RunLogSource, clock: Clock, options: ExecutorOptions) {
    this.ctx = createContext({ ports, services, state, runLog, clock, options });
  }

  /** The stories with a status that is not in the tracker yet. The tick reads them also when they are finished. */
  openStatusStories(): string[] {
    return [...this.ctx.openStatus];
  }

  /** Runs the actions in order. */
  async execute(actions: readonly Action[]): Promise<ExecutionReport> {
    const report: ExecutionReport = { executed: 0, skipped: 0, failedStories: [], stopped: new StoppedWork() };
    for (const action of actions) {
      if (this.ctx.options.dryRun === true) {
        (this.ctx.options.out ?? ((line: string) => process.stdout.write(`${line}\n`)))(JSON.stringify(action));
        report.executed += 1;
        continue;
      }
      const key = storyKeyOf(action);
      if (report.stopped.stopsAction(key, action)) {
        report.skipped += 1;
        continue;
      }
      const hold = await checkHold(this.ctx, action, key);
      if (hold.reason !== undefined) {
        report.skipped += 1;
        stop(report, key, action);
        continue;
      }
      const slot = takeSlot(this.ctx, action, key);
      if (slot.reason !== undefined) {
        // The kill switch is on or all slots are in use: the action is not a failure. It waits and `decide` gives it again at a later tick.
        report.skipped += 1;
        stop(report, key, action);
        continue;
      }
      try {
        await releaseTries(this.ctx, key, hold.released);
        await this.run(action);
        await settleSuccess(this.ctx, action, key);
        report.executed += 1;
        // The kill hook of T-20: after an action with an `idempotencyKey` it can stop the process (test-strategy section 3).
        killAfterWrite(action);
      } catch (error) {
        stop(report, key, action);
        await this.fail(action, key, error);
      } finally {
        slot.release();
      }
      await settleCosts(this.ctx, key);
    }
    return report;
  }

  private run(action: Action): Promise<void> {
    // `HANDLERS[action.kind]` takes the action of its own kind. The table type checks each entry, so one cast here is enough.
    return (HANDLERS[action.kind] as (ctx: ExecContext, action: Action) => Promise<void>)(this.ctx, action);
  }

  /** The facts of a failed action for the Team Lead. */
  private failureOf(action: Action, key: string, record: StoryRecord | undefined, error: unknown): StepFailure {
    const { ctx } = this;
    const step = stepOf(action, key, record);
    const part = step.partNumber === undefined ? undefined : record?.parts.find((entry) => entry.number === step.partNumber);
    const role = isTrackedAction(action) ? systemOf(action.kind) : codeHostRole(error, ctx.options.codeHostModules ?? []);
    const info = { ...step, storyKey: key, state: part?.state ?? record?.state ?? 'UNKNOWN', time: ctx.clock.now(), ...(role === undefined ? {} : { system: role }) };
    return failureFromError(info, error, ctx.options.mask ?? ((text) => mask(text, [])));
  }

  private async fail(action: Action, key: string, error: unknown): Promise<void> {
    const { ctx } = this;
    const record = await ctx.state.load(key).catch(() => undefined);
    const failure = this.failureOf(action, key, record, error);
    // A unit that saved a good outcome ended well and only a later step failed. Its result stays, and the unit has no failure.
    const ended = isUnitStart(action) && (await hasGoodOutcome(ctx.paths.storyDir(key), failure.unitId).catch(() => false));
    if (!ended) ctx.services.failures.report(failure);
    holdUndecided(ctx, action, key, record?.state, failure);
    ctx.options.logger?.error('Action failed', { storyKey: key, action: action.kind, kind: failure.kind, message: failure.message, ...(failure.kind === 'unknown' && failure.logExcerpt !== undefined ? { stack: failure.logExcerpt } : {}) });
    const event = { kind: 'action-failed', storyKey: key, action: action.kind, errorKind: failure.kind, message: failure.message };
    try {
      await ctx.runLog(key).append(event);
      if (isUnitStart(action) && !ended) await saveOutcome(ctx.paths.storyDir(key), failedOutcome(action, failure), ctx.clock.now());
    } catch {
      // A start request that has no key yet has no story folder, so there is no run log. The logger has the failure.
    }
  }
}
