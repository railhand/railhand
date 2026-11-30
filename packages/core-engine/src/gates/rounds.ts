import type { ErrorKind, GateId } from '@railhand/core-api';
import type { GateResult } from './types.ts';

/** The four fix loops of a part (FR-411). */
export type LoopName = 'gates' | 'ci' | 'bot' | 'rebase';

/** What a part does after a failure of a loop. */
export type LoopState = 'FIXING' | 'BLOCKED' | 'HUMAN_REVIEW';

/** The next step of a loop and its new counter. */
export interface LoopDecision {
  state: LoopState;
  /** The counter after this decision. It grows only when a fix round starts. */
  rounds: number;
}

/**
 * Compares the counter of a loop with `limits.maxFixRounds` (AC-411.1). Below the limit the part goes to `FIXING` and the counter grows.
 * At the limit the part is `BLOCKED`, except the bot comment loop, which continues to `HUMAN_REVIEW` (AC-313.4).
 */
export function loopDecision(loop: LoopName, rounds: number, maxFixRounds: number): LoopDecision {
  if (rounds < maxFixRounds) return { state: 'FIXING', rounds: rounds + 1 };
  return { state: loop === 'bot' ? 'HUMAN_REVIEW' : 'BLOCKED', rounds };
}

/** What the workflow does with the results of a gate run. */
export interface GateVerdict {
  /**
   * `CONTINUE`: no gate failed, go to the next step. `FIXING`: send the failures to the fix agent.
   * `BLOCKED`: the round limit is reached. `LEAD`: a gate had an `ERROR`, the Team Lead decides and no fix agent runs (AC-401.3).
   */
  next: 'CONTINUE' | 'FIXING' | 'BLOCKED' | 'LEAD';
  gateRounds: number;
  /** The gates that failed, for the fix input. */
  failed: GateId[];
  /** Set when `next` is `LEAD`. The kind of the incident for the Team Lead. */
  errorKind?: ErrorKind;
}

/**
 * Turns the results of one gate run into the next step (AC-404.4, AC-401.3, FR-411).
 * An `ERROR` goes to the Team Lead as kind `transient` and never to a fix agent. A `FAILED` gate starts a fix round and
 * the counter of the gate loop grows by one. `NOT_VERIFIED` does not block.
 */
export function afterGates(results: readonly GateResult[], gateRounds: number, maxFixRounds: number): GateVerdict {
  const errored = results.find((result) => result.status === 'ERROR');
  if (errored !== undefined) return { next: 'LEAD', gateRounds, failed: [], errorKind: errored.errorKind ?? 'transient' };
  const failed = results.filter((result) => result.status === 'FAILED').map((result) => result.gate);
  if (failed.length === 0) return { next: 'CONTINUE', gateRounds, failed };
  const decision = loopDecision('gates', gateRounds, maxFixRounds);
  return { next: decision.state === 'FIXING' ? 'FIXING' : 'BLOCKED', gateRounds: decision.rounds, failed };
}
