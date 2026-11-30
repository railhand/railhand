import { OrchError } from '@railhand/core-api';
import type { AgentRunOutcome } from '@railhand/core-api';
import type { Executed } from './launch.ts';
import type { ResultCheck } from './result.ts';
import type { UnitFailure, UnitFailureOutcome } from './types.ts';

/** The statuses after which the saved session is dropped (AC-602.2). */
const SESSION_LOST = new Set<string>(['stalled', 'crashed', 'timeout']);

/** What one agent run gave, before the result is read. */
export type Verdict = { kind: 'failed'; outcome: UnitFailureOutcome; message: string; error?: OrchError } | { kind: 'completed' };

/** True when the outcome loses the saved session. */
export function losesSession(outcome: UnitFailureOutcome | AgentRunOutcome['status']): boolean {
  return SESSION_LOST.has(outcome);
}

/** Decides if a run failed before its `result.json` is read: a change of the git settings, a guard violation or a status other than `completed`. */
export function judge(executed: Executed): Verdict {
  const gitChanges = executed.gitChanges ?? [];
  if (gitChanges.length > 0) {
    return { kind: 'failed', outcome: 'failed', message: `The agent changed the git settings of the checkout. The orchestrator restored the saved copy. ${gitChanges.join('. ')}` };
  }
  if (executed.violations.length > 0) {
    return { kind: 'failed', outcome: 'read-only-violation', message: `A read-only run changed files. They were restored. ${executed.violations.join('. ')}` };
  }
  const { status, message } = executed.outcome;
  if (status === 'completed') return { kind: 'completed' };
  return { kind: 'failed', outcome: status, message: message ?? `The agent run ended with the status ${status}`, ...(executed.error === undefined ? {} : { error: executed.error }) };
}

/** The HTTP status that the module reports: `httpStatus` of the error, or `details.status` (the claude-code module puts it there). */
function statusOf(source: OrchError): number | undefined {
  const status = source.details?.status;
  return source.httpStatus ?? (typeof status === 'number' && Number.isInteger(status) ? status : undefined);
}

/**
 * The `UnitFailure` for an outcome. The error kind is `agent` (FR-601), except when the agent module threw an `OrchError`
 * (HTTP 429 or 5xx, a login problem): then the kind, the system, the HTTP status and `retryAfterMs` of that error are kept,
 * so the Team Lead can wait and retry, wait for the whole module on 429, and open the breaker of the agent.
 */
export function failure(base: Pick<UnitFailure, 'unitId' | 'promptId' | 'runDir' | 'costUsd' | 'runs'>, outcome: UnitFailureOutcome, message: string, source?: OrchError): UnitFailure {
  const details = { unitId: base.unitId, promptId: base.promptId, outcome, runDir: base.runDir };
  const status = source === undefined ? undefined : statusOf(source);
  const error =
    source === undefined
      ? new OrchError('agent', message, { system: 'agent-run', details })
      : new OrchError(source.kind, source.message, { system: source.system, details: { ...source.details, ...details }, ...(status === undefined ? {} : { httpStatus: status }), ...(source.retryAfterMs === undefined ? {} : { retryAfterMs: source.retryAfterMs }) });
  return { ok: false, ...base, error, outcome, dropSession: losesSession(outcome) };
}

/** The text for the `validationErrors` variable of the repair run. */
export function validationText(check: Extract<ResultCheck, { ok: false }>): string {
  return check.errors.map((line) => `- ${line}`).join('\n');
}
