import { errorMessage, isOrchError } from '@railhand/core-api';
import type { ErrorKind } from '@railhand/core-api';
import type { StepFailure } from '../engine/services.ts';

/** The facts that the executor knows about the step that failed. */
export interface StepInfo {
  storyKey: string;
  partNumber?: number;
  unitId: string;
  step: string;
  state: string;
  time: Date;
  /** The system role of the action (`tracker`, `code-host`, `docs`), or `code-host` for a code host error of a unit. It replaces the module ID of the error, so one name is used on both sides of the Team Lead. */
  system?: string;
}

const MAX_STACK_LINES = 20;

/**
 * Makes the failure record of the Team Lead from a thrown error. An error that is not an `OrchError` has kind `unknown`.
 * `mask` hides the secrets of the stack before the stack is cut to its first lines (AC-804.5).
 */
export function failureFromError(info: StepInfo, error: unknown, mask: (text: string) => string): StepFailure {
  const kind: ErrorKind = isOrchError(error) ? error.kind : 'unknown';
  const base: StepFailure = {
    storyKey: info.storyKey,
    unitId: info.unitId,
    step: info.step,
    state: info.state,
    kind,
    message: errorMessage(error),
    time: info.time.toISOString(),
  };
  if (info.partNumber !== undefined) base.partNumber = info.partNumber;
  // An error that is not an `OrchError` is usually a bug. Its stack goes to the failure record.
  if (kind === 'unknown' && error instanceof Error && error.stack !== undefined) base.logExcerpt = mask(error.stack).split('\n').slice(0, MAX_STACK_LINES).join('\n');
  if (isOrchError(error)) {
    base.system = info.system ?? error.system;
    if (error.httpStatus !== undefined) base.httpStatus = error.httpStatus;
    if (error.retryAfterMs !== undefined) base.retryAfterMs = error.retryAfterMs;
  }
  return base;
}
