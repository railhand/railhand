import type { AgentRunOutcome, ErrorKind, ModuleContext } from '@railhand/core-api';
import type { PiStreamSummary } from './stream.ts';

/** The limit that made the module stop the process (AC-1314). */
export type StopLimit = { kind: 'turns'; maxTurns: number } | { kind: 'cost'; maxCostUsd: number };

/** The facts of a finished process. */
export interface Finished {
  summary: PiStreamSummary;
  exitCode: number;
  timedOut: boolean;
  /** True when `exec` stopped the process because it wrote nothing for too long. */
  stalled: boolean;
  /** True when the signal of the engine was aborted. */
  aborted: boolean;
  /** The limit that the module hit, when it stopped the process itself. */
  limit?: StopLimit;
  /** True for a run with a local model. The cost is then 0 (AC-1312.5). */
  local: boolean;
  /** The last lines that the process wrote to stderr, joined with a space. */
  lastErrorLine?: string;
}

/** Texts that the config adds to the built-in rules (AC-1315.1). */
export interface OutcomeRules {
  authPatterns: readonly RegExp[];
  transientPatterns: readonly RegExp[];
}

/** An error that the runner throws as an `OrchError`. */
export interface RunError {
  kind: ErrorKind;
  message: string;
  details: Record<string, unknown>;
}

export type Decision = { outcome: Omit<AgentRunOutcome, 'logFile'> } | { error: RunError };

const NO_RULES: OutcomeRules = { authPatterns: [], transientPatterns: [] };
const TRANSIENT = /\b(429|5\d\d)\b/;
/** An HTTP 429 answer of the service, in the form `429: {...}` or `HTTP 429`. A port or a token count does not match. */
const RATE_LIMITED = /^429\b|\bHTTP 429\b/;
/** A network problem: the server is stopped, restarting or too slow, or the name does not resolve (AC-1313.4). */
const NETWORK = /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|CLOSED))\b|connection refused|unable to connect|can't reach the api|fetch failed|socket hang up|other side closed|request timed out/i;
const LOGIN = /\b(401|403)\b/;

function common(done: Finished): Pick<AgentRunOutcome, 'sessionId' | 'costUsd' | 'turns' | 'usage'> {
  const { summary } = done;
  return {
    ...(summary.usage === undefined ? {} : { usage: summary.usage }),
    ...(summary.sessionId === undefined ? {} : { sessionId: summary.sessionId }),
    turns: summary.turns,
    costUsd: done.local ? 0 : summary.costUsd,
  };
}

function limitMessage(limit: StopLimit): string {
  return limit.kind === 'turns' ? `Reached maximum number of turns (${String(limit.maxTurns)})` : `Reached the cost limit of ${String(limit.maxCostUsd)} USD`;
}

/** The rules 1 to 5 of AC-1313.2: time, stall, limit and abort. */
function early(done: Finished): Decision | undefined {
  const { summary } = done;
  if (done.timedOut) return { outcome: { status: 'timeout', message: 'time limit reached', ...common(done) } };
  if (done.stalled) return { outcome: { status: 'stalled', message: 'no output for too long', ...common(done) } };
  if (done.limit !== undefined) return { outcome: { status: 'crashed', message: limitMessage(done.limit), ...common(done) } };
  if (done.aborted || summary.settledAborted === true) return { outcome: { status: 'crashed', message: done.aborted ? 'the run was stopped' : 'pi aborted the run', ...common(done) } };
  return undefined;
}

/** The text of the error: the message of the last assistant message, then the final error of a retry, then the last lines of stderr. */
function errorText(done: Finished): string {
  const { summary } = done;
  return (summary.errorMessage ?? summary.finalError ?? done.lastErrorLine ?? '').trim();
}

function classify(done: Finished, rules: OutcomeRules): Decision {
  const message = errorText(done);
  const details = { costUsd: done.local ? 0 : done.summary.costUsd, turns: done.summary.turns };
  if (TRANSIENT.test(message) || NETWORK.test(message) || rules.transientPatterns.some((pattern) => pattern.test(message))) {
    // With `details.status` 429 the core makes all units of this module wait, not only this one (AC-702.7).
    const status = RATE_LIMITED.test(message) ? { status: 429 } : {};
    return { error: { kind: 'transient', message: `pi error: ${message.slice(0, 300)}`, details: { ...details, ...status } } };
  }
  if (LOGIN.test(message) || rules.authPatterns.some((pattern) => pattern.test(message))) {
    return { error: { kind: 'permanent', message: `pi login or key problem: ${message.slice(0, 300)}`, details } };
  }
  const text = message === '' ? (done.summary.agentEnd ? 'pi ended without a usable answer' : `pi exited with exit code ${String(done.exitCode)} before the end of the run`) : message.slice(0, 300);
  return { outcome: { status: done.summary.agentEnd ? 'failed' : 'crashed', message: text, ...common(done) } };
}

/**
 * Maps the facts of a finished process to an outcome or an error (AC-1313.2). The first rule that matches wins. The status
 * `waiting-for-input` never comes out. Pure.
 */
export function decideOutcome(done: Finished, rules: OutcomeRules = NO_RULES): Decision {
  const first = early(done);
  if (first !== undefined) return first;
  const { summary } = done;
  const failedLast = summary.lastStopReason === 'error' || summary.lastStopReason === 'aborted';
  if (done.exitCode === 0 && summary.agentEnd && summary.assistantMessages > 0 && !failedLast) {
    return { outcome: { status: 'completed', ...common(done) } };
  }
  return classify(done, rules);
}

/** Masks the texts of a finished run that `decideOutcome` cuts to a short message, so no cut can divide a secret (AC-804.5). */
export function maskFinished(done: Finished, ctx: Pick<ModuleContext, 'mask'>): Finished {
  const mask = (text: string): string => ctx.mask?.(text) ?? text;
  const { summary } = done;
  const masked = {
    ...summary,
    ...(summary.errorMessage === undefined ? {} : { errorMessage: mask(summary.errorMessage) }),
    ...(summary.finalError === undefined ? {} : { finalError: mask(summary.finalError) }),
  };
  return { ...done, summary: masked, ...(done.lastErrorLine === undefined ? {} : { lastErrorLine: mask(done.lastErrorLine) }) };
}
