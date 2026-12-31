import type { Clock, ErrorKind, Finding, ModuleLogger } from '@railhand/core-api';
import type { CollectedDiff } from './diff.ts';
import { renderResultsTable } from './report.ts';
import { gateFromChecks } from './result.ts';
import { plannedReviews } from '../runs/review-checks.ts';
import type { UnitFailure, UnitInput } from '../runs/types.ts';
import type { CheckResult, GateErrorFacts, GateInput, GateResult, ReviewOutcome, ReviewRunner } from './types.ts';

/** The name of the file with the results of Gates 2 to 5 in the context of a review run (AC-409.3). */
export const GATE_RESULTS_FILE = 'gate-results.md';

/** The severities that fail a review (AC-409.4). */
const BLOCKING = new Set(['CRITICAL', 'HIGH']);

/** True when a finding has a blocking severity. */
export function isBlocking(finding: Finding): boolean {
  return BLOCKING.has(finding.severity);
}

function hasRuleId(value: unknown): value is Finding {
  return typeof value === 'object' && value !== null && typeof (value as { ruleId?: unknown }).ruleId === 'string' && (value as { ruleId: string }).ruleId.trim() !== '';
}

/** A review run that failed, with the kind and the facts of the agent error. */
export interface ReviewFailure {
  id: string;
  reason: string;
  errorKind: ErrorKind;
  errorFacts: GateErrorFacts;
}

function errorFactsOf(failure: UnitFailure): GateErrorFacts {
  const { system, httpStatus, retryAfterMs } = failure.error;
  return { system, ...(httpStatus === undefined ? {} : { httpStatus }), ...(retryAfterMs === undefined ? {} : { retryAfterMs }), outcome: failure.outcome, runDir: failure.runDir };
}

/**
 * Runs one read-only review prompt with the output schema `findings`. A finding without `ruleId` is dropped and logged (AC-409.2).
 * A run that fails gives a failure with the reason of the agent error.
 */
export async function runFindingsUnit(agents: ReviewRunner, unit: UnitInput, id: string, origin: ReviewOutcome['origin'], logger?: ModuleLogger): Promise<ReviewOutcome | ReviewFailure> {
  const result = await agents.run(unit);
  if (!result.ok) return { id, reason: `the review ${id} did not give a result (${result.outcome}): ${result.error.message}`, errorKind: result.error.kind, errorFacts: errorFactsOf(result) };
  const raw = (result.result as { findings?: unknown }).findings;
  const list: unknown[] = Array.isArray(raw) ? (raw as unknown[]) : [];
  const findings = list.filter(hasRuleId);
  const dropped = list.length - findings.length;
  if (dropped > 0) logger?.warn('Dropped findings without ruleId', { review: id, dropped, unit: result.unitId });
  return { id, origin, findings, dropped, costUsd: result.costUsd };
}

/** True for a failed review run. */
export function isFailure(value: ReviewOutcome | ReviewFailure): value is ReviewFailure {
  return 'reason' in value;
}

/** The prompts of the catalog that have no `repoKnowledge` variable. `review-code-spec` reads the knowledge files of its context (AC-2002.6). */
const WITHOUT_KNOWLEDGE_VARIABLE: readonly string[] = ['review-code-spec'];

function unitFor(input: GateInput, promptId: string, diff: CollectedDiff, gateResults: string): UnitInput {
  const knowledge = WITHOUT_KNOWLEDGE_VARIABLE.includes(promptId) ? {} : { repoKnowledge: input.repoKnowledge };
  return {
    storyKey: input.storyKey,
    partNumber: input.partNumber,
    promptId,
    round: input.round,
    variables: { specPart: input.specPart, diff: diff.text, gateResults, reviewTarget: 'part', ...knowledge },
    contextFiles: [...(input.contextFiles ?? []).filter((file) => file.name !== GATE_RESULTS_FILE), { name: GATE_RESULTS_FILE, content: gateResults }],
    baseDir: input.baseDir,
    checkout: input.checkout,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  };
}

/** A plugin review check that did not run only adds a finding. It never changes the result of the gate (AC-607.2). */
function notRunOutcome(id: string, reason: string): ReviewOutcome {
  const finding: Finding = { id: `${id}-not-run`, severity: 'MEDIUM', ruleId: 'REVIEW-CHECK-NOT-RUN', quote: id, text: `The review check ${id} did not run: ${reason}`, fix: 'Check the plugin review check and run the review again.' };
  return { id, origin: 'plugin', findings: [finding], dropped: 0, costUsd: 0 };
}

/** The check of a review that gave its findings. Only a core review can fail the gate (AC-607.2). */
function checkOfReview(review: ReviewOutcome): CheckResult {
  const blocking = review.origin === 'core' ? review.findings.filter(isBlocking) : [];
  return blocking.length > 0
    ? { id: review.id, status: 'FAILED', reason: `${String(blocking.length)} CRITICAL or HIGH findings` }
    : { id: review.id, status: 'PASSED', reason: `${String(review.findings.length)} findings, none blocking` };
}

/** The error of the gate when more than one review failed: a `permanent` one wins, because a retry cannot repair it. */
function worseFailure(first: ReviewFailure | undefined, next: ReviewFailure): ReviewFailure {
  return first === undefined || (next.errorKind === 'permanent' && first.errorKind !== 'permanent') ? next : first;
}

/** A review gate with the status `ERROR` gets the kind and the facts of the failed run (AC-702.1). A stop has no failed run. */
export function errorGate(gate: GateResult, failure: ReviewFailure | undefined): GateResult {
  if (failure === undefined) return { ...gate, errorKind: 'agent' };
  return { ...gate, errorKind: failure.errorKind, errorFacts: failure.errorFacts };
}

/** What Gate 6 needs besides the gate input. */
export interface Gate6Options {
  agents: ReviewRunner;
  diff: CollectedDiff;
  /** The results of Gates 2 to 5. */
  earlier: readonly GateResult[];
  clock: Clock;
  logger?: ModuleLogger;
}

/**
 * Gate 6 (FR-409). It runs the reviews one after the other as read-only runs, with the results of Gates 2 to 5 as a context file.
 * The gate is `FAILED` when a core review leaves a `CRITICAL` or `HIGH` finding. Findings of plugin checks only add to the report (AC-607.2).
 * The caller must commit the work of the part first, because a read-only run refuses a checkout with uncommitted changes.
 */
export async function runGate6(input: GateInput, options: Gate6Options): Promise<GateResult> {
  const { agents, diff, earlier, clock, logger } = options;
  const started = clock.now().getTime();
  const saved = input.gateResults?.trim() ?? '';
  const gateResults = earlier.length === 0 && saved !== '' ? input.gateResults ?? '' : renderResultsTable(earlier);
  const checks: CheckResult[] = [];
  const reviews: ReviewOutcome[] = [];
  let failure: ReviewFailure | undefined;
  for (const planned of plannedReviews(input.reviewChecks ?? [], diff.files.map((file) => file.path))) {
    // After a stop no review starts. The gate is then `ERROR`, so a gate without all its reviews never passes.
    if (input.signal?.aborted === true) {
      checks.push({ id: planned.id, status: 'ERROR', reason: 'the review did not start, because the run was stopped' });
      break;
    }
    const outcome = await runFindingsUnit(agents, unitFor(input, planned.promptId, diff, gateResults), planned.id, planned.origin, logger);
    if (isFailure(outcome)) {
      if (planned.origin === 'core') {
        checks.push({ id: planned.id, status: 'ERROR', reason: outcome.reason });
        failure = worseFailure(failure, outcome);
      } else {
        logger?.warn('A plugin review check did not run', { review: planned.id, reason: outcome.reason });
        reviews.push(notRunOutcome(planned.id, outcome.reason));
      }
      continue;
    }
    reviews.push(outcome);
    checks.push(checkOfReview(outcome));
  }
  const result = gateFromChecks(6, checks, clock.now().getTime() - started, [], { reviews });
  return result.status === 'ERROR' ? errorGate(result, failure) : result;
}
