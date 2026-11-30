import type { BreakerState, LeadConfig } from './types.ts';

/** The input of one breaker step: what happened to one system since the last tick. */
export interface BreakerInput {
  /** New transient failures of the system. */
  newFailures: number;
  /** Units of the system that ended well. */
  successes: number;
}

/** The result of one breaker step. */
export interface BreakerStep {
  state: BreakerState;
  /** `opened` and `closed` each give one notification (AC-703.6). */
  event?: 'opened' | 'closed';
}

/** A closed breaker with no failures. */
export function closedBreaker(system: string): BreakerState {
  return { system, failures: 0, status: 'closed' };
}

function cooldownEnd(since: string | undefined, cfg: Pick<LeadConfig, 'breaker'>): number {
  return (since === undefined ? 0 : Date.parse(since)) + cfg.breaker.cooldownMinutes * 60_000;
}

function stepClosed(state: BreakerState, input: BreakerInput, cfg: Pick<LeadConfig, 'breaker'>, now: Date): BreakerStep {
  const failures = input.newFailures > 0 ? state.failures + input.newFailures : input.successes > 0 ? 0 : state.failures;
  if (failures >= cfg.breaker.failures) return { state: { system: state.system, failures, status: 'open', since: now.toISOString() }, event: 'opened' };
  return { state: { system: state.system, failures, status: 'closed' } };
}

function stepOpen(state: BreakerState, cfg: Pick<LeadConfig, 'breaker'>, now: Date): BreakerStep {
  if (now.getTime() < cooldownEnd(state.since, cfg)) return { state };
  return { state: { ...state, status: 'half-open' } };
}

function stepHalfOpen(state: BreakerState, input: BreakerInput, cfg: Pick<LeadConfig, 'breaker'>, now: Date): BreakerStep {
  if (input.newFailures > 0) return { state: { system: state.system, failures: state.failures, status: 'open', since: now.toISOString() } };
  if (input.successes > 0) return { state: closedBreaker(state.system), event: 'closed' };
  if (state.testUnit !== undefined && now.getTime() >= cooldownEnd(state.testSince, cfg)) {
    return { state: { system: state.system, failures: state.failures, status: state.status, ...(state.since === undefined ? {} : { since: state.since }) } };
  }
  return { state };
}

/**
 * One step of the circuit breaker of a system (AC-703.6). It is a pure function.
 * The breaker opens after `breaker.failures` transient failures in a row, waits `breaker.cooldownMinutes`,
 * then lets one test unit through (half-open). A success of the test unit closes it, a failure opens it again.
 */
export function stepBreaker(state: BreakerState, input: BreakerInput, cfg: Pick<LeadConfig, 'breaker'>, now: Date): BreakerStep {
  if (state.status === 'closed') return stepClosed(state, input, cfg, now);
  if (state.status === 'open') return stepOpen(state, cfg, now);
  return stepHalfOpen(state, input, cfg, now);
}

/** True when the breaker lets a new unit of the system start. A half-open breaker lets one test unit through. */
export function breakerAllows(state: BreakerState | undefined): boolean {
  if (state === undefined || state.status === 'closed') return true;
  return state.status === 'half-open' && state.testUnit === undefined;
}

/** Marks a unit as the test unit of a half-open breaker. */
export function withTestUnit(state: BreakerState, unit: string, now: Date): BreakerState {
  return { ...state, testUnit: unit, testSince: now.toISOString() };
}

/** Keeps the breaker states of a process in memory. The composition root saves them in the work folder (`breaker-file.ts`) and restores them at the start. */
export class BreakerBook {
  readonly #states = new Map<string, BreakerState>();
  readonly #successes: string[] = [];

  /** Notes that a write to a system worked, outside a unit (for example a tracker or code host write of the executor). The next Team Lead tick counts it. */
  noteSuccess(system: string): void {
    this.#successes.push(system);
  }

  /** The systems with a successful write since the last call. The list is cleared. */
  takeSuccesses(): string[] {
    return this.#successes.splice(0);
  }

  /** All states that are not closed with zero failures. */
  states(): BreakerState[] {
    return [...this.#states.values()].map((state) => ({ ...state }));
  }

  /** Sets the states that were saved by an earlier process. */
  restore(states: readonly BreakerState[]): void {
    for (const state of states) this.apply(state);
  }

  /** Saves a state. A closed breaker with no failures is forgotten. */
  apply(state: BreakerState): void {
    if (state.status === 'closed' && state.failures === 0) this.#states.delete(state.system);
    else this.#states.set(state.system, { ...state });
  }
}
