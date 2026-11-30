import { createHash } from 'node:crypto';
import type { ErrorKind, FailureWhat, LastFailure } from '@railhand/core-api';
import type { Counters, Failure, LeadChoice, LeadConfig, LeadRule, LeadStory, OnErrorAction } from './types.ts';

const BASE_WAIT_MS = 10_000;
const MAX_BACKOFF_MS = 300_000;

/** The unit ID without the round, for example `TASK-0001:fix-spec`. */
export function unitFamily(unitId: string): string {
  const cut = unitId.lastIndexOf(':');
  return cut < 0 ? unitId : unitId.slice(0, cut);
}

/** The message in a form that stays the same when numbers, hashes and spaces change. */
export function normalizeMessage(message: string): string {
  return message
    .toLowerCase()
    .replaceAll(/\b[0-9a-f]{8,}\b/g, '#')
    .replaceAll(/\d+/g, '#')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** SHA-256 of the normalized message (AC-704.5). */
export function messageFingerprint(message: string): string {
  return createHash('sha256').update(normalizeMessage(message)).digest('hex');
}

/** The record of a failure, to find the same failure again (AC-704.5). */
export function lastFailureOf(failure: Failure): LastFailure {
  return { unit: failure.unitId, step: failure.step, kind: failure.kind, fingerprint: messageFingerprint(failure.message), time: failure.time };
}

/**
 * The last failure of the unit family of this failure (AC-704.5). The failures of other parts and steps do not count.
 * A unit of the family that ended well after the failure ends the series: the same message later is a new problem.
 */
export function lastOfFamily(story: Pick<LeadStory, 'lastFailure' | 'lastFailures' | 'succeeded'>, failure: Pick<Failure, 'unitId'>): LastFailure | undefined {
  const family = unitFamily(failure.unitId);
  const own = story.lastFailures?.[family];
  const last = own ?? (story.lastFailure !== undefined && unitFamily(story.lastFailure.unit) === family ? story.lastFailure : undefined);
  if (last === undefined) return undefined;
  return story.succeeded.some((unit) => unit.family === family && unit.time > last.time) ? undefined : last;
}

/** True when the failure has the same step, kind and message fingerprint as the last failure of an earlier unit. */
export function sameAsLast(failure: Failure, last: LastFailure | undefined): boolean {
  if (last === undefined || last.unit === failure.unitId) return false;
  return last.step === failure.step && last.kind === failure.kind && last.fingerprint === messageFingerprint(failure.message);
}

/** What happened, for the failure record (AC-706.1). */
export function whatOf(failure: Failure): FailureWhat {
  if (failure.outcome === 'stalled' || failure.outcome === 'timeout') return 'stall';
  if (failure.outcome === 'crashed') return 'agent crash';
  return 'error';
}

/** The key of the fix counters in `LeadStory.fixRounds`. */
export function loopKey(partNumber: number | undefined): string {
  return partNumber === undefined ? 'story' : String(partNumber);
}

/** The counters that limit the Team Lead for this failure. */
export function countersFor(story: LeadStory, failure: Failure): Counters {
  const family = unitFamily(failure.unitId);
  const key = loopKey(failure.partNumber);
  return {
    fixRounds: story.fixRounds[key] ?? 0,
    adviceCalls: story.counters.adviceCalls,
    transientRetries: story.counters.transientRetries[family] ?? 0,
    restarts: story.counters.restarts[failure.unitId] ?? 0,
    replans: story.replans[key] ?? 0,
  };
}

/** The wait before a transient retry (AC-702.1): `retryAfterMs` as given, else 10 s doubled each time up to 5 minutes. */
export function waitMs(failure: Failure, retries: number, cfg: Pick<LeadConfig, 'maxWaitMinutes'>): number {
  if (failure.retryAfterMs !== undefined) return Math.min(Math.max(failure.retryAfterMs, 0), cfg.maxWaitMinutes * 60_000);
  return Math.min(BASE_WAIT_MS * 2 ** retries, MAX_BACKOFF_MS);
}

/** The kind that the rules use. HTTP 429 is always transient (AC-702.7), whatever kind the module gave. */
export function effectiveKind(failure: Failure): ErrorKind {
  return failure.httpStatus === 429 ? 'transient' : failure.kind;
}

/** What a rule decided for a failure. */
export type Verdict =
  | { type: 'choice'; choice: LeadChoice; inputs: Record<string, unknown> }
  | { type: 'block'; rule: LeadRule; reason: string; reportBy: 'template' | 'advisor'; inputs: Record<string, unknown> }
  | { type: 'ask'; rule: LeadRule; counters: Counters; inputs: Record<string, unknown> };

const DEFAULTS: Record<ErrorKind, OnErrorAction> = { transient: 'retry', permanent: 'block', agent: 'ask', unknown: 'ask' };

function inputsOf(failure: Failure, counters: Counters): Record<string, unknown> {
  return {
    unit: failure.unitId,
    step: failure.step,
    errorKind: failure.kind,
    ...(failure.system === undefined ? {} : { system: failure.system }),
    ...(failure.httpStatus === undefined ? {} : { httpStatus: failure.httpStatus }),
    ...(failure.outcome === undefined ? {} : { outcome: failure.outcome }),
    ...counters,
  };
}

function transientVerdict(failure: Failure, counters: Counters, cfg: LeadConfig, now: Date, inputs: Record<string, unknown>): Verdict {
  if (counters.transientRetries >= cfg.maxTransientRetries) {
    const reason = `The unit failed with a transient error ${String(counters.transientRetries + 1)} times. Retry limit: ${String(cfg.maxTransientRetries)}.`;
    return { type: 'block', rule: 'LEAD-TRANSIENT-LIMIT', reason, reportBy: 'template', inputs };
  }
  const ms = waitMs(failure, counters.transientRetries, cfg);
  const waitUntil = new Date(now.getTime() + ms).toISOString();
  const reason = `Transient error, wait ${String(Math.round(ms / 1000))} s and retry (retry ${String(counters.transientRetries + 1)} of ${String(cfg.maxTransientRetries)}).`;
  return { type: 'choice', choice: { rule: 'LEAD-TRANSIENT', action: 'wait', reason, waitUntil }, inputs: { ...inputs, waitMs: ms } };
}

function askVerdict(failure: Failure, counters: Counters, cfg: LeadConfig, inputs: Record<string, unknown>): Verdict {
  if (cfg.advisor === 'none') return { type: 'block', rule: 'LEAD-ASK', reason: 'The failure needs advice and no advisor is set (advisor: none).', reportBy: 'template', inputs };
  if (counters.adviceCalls >= cfg.maxAdviceCalls) {
    return { type: 'block', rule: 'LEAD-ADVICE-LIMIT', reason: `The advisor was asked ${String(counters.adviceCalls)} times for this story. Limit: ${String(cfg.maxAdviceCalls)}.`, reportBy: 'template', inputs };
  }
  const stalled = failure.outcome === 'stalled' || failure.outcome === 'timeout';
  return { type: 'ask', rule: stalled ? 'LEAD-STALL' : 'LEAD-ASK', counters, inputs };
}

/**
 * Applies the fixed rules of FR-702 and AC-704 to one new failure.
 * The result is a choice, a block, or the need to ask the advisor. It does no I/O.
 */
export function classifyFailure(story: LeadStory, failure: Failure, cfg: LeadConfig, now: Date): Verdict {
  const counters = countersFor(story, failure);
  const inputs = inputsOf(failure, counters);
  if (failure.outcome === 'waiting-for-input') {
    return { type: 'block', rule: 'LEAD-INPUT', reason: 'The agent waits for input and no person can answer a run.', reportBy: 'template', inputs };
  }
  const kind = effectiveKind(failure);
  if (kind !== 'transient' && sameAsLast(failure, lastOfFamily(story, failure))) {
    return { type: 'block', rule: 'LEAD-SAME-FAILURE', reason: 'The same failure came again after the last action.', reportBy: 'template', inputs };
  }
  const mapped = cfg.onError[kind] ?? DEFAULTS[kind];
  if (mapped === 'block') {
    return { type: 'block', rule: 'LEAD-PERMANENT', reason: failure.kind === 'permanent' ? 'A permanent error. A retry will not help.' : `Configured: ${failure.kind} errors block (teamLead.onError).`, reportBy: 'template', inputs };
  }
  if (mapped === 'retry' && kind === 'transient') return transientVerdict(failure, counters, cfg, now, inputs);
  if (counters.fixRounds >= cfg.maxFixRounds) {
    return { type: 'block', rule: 'LEAD-LIMIT', reason: `The fix loop used ${String(counters.fixRounds)} rounds. Limit: ${String(cfg.maxFixRounds)}.`, reportBy: 'advisor', inputs };
  }
  if (mapped === 'retry') {
    return { type: 'choice', choice: { rule: 'LEAD-ASK', action: 'retry', reason: `Configured: ${failure.kind} errors are retried (teamLead.onError).` }, inputs };
  }
  return askVerdict(failure, counters, cfg, inputs);
}
