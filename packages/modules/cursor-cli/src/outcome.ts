import type { AgentRunOutcome, ErrorKind, ModuleContext } from '@railhand/core-api';
import { httpStatusOf, type StreamSummary } from './stream.ts';

/** The facts of a finished process. */
export interface Finished {
  summary: StreamSummary;
  exitCode: number;
  timedOut: boolean;
  /** True when the signal of the engine was aborted. */
  aborted: boolean;
  /** True when `exec` stopped the process because it wrote nothing for too long. */
  stalled?: boolean;
  /** The last line that the process wrote to stderr. */
  lastErrorLine?: string;
}

/** An error that the runner throws as an `OrchError`. */
interface RunError {
  kind: ErrorKind;
  message: string;
  details: Record<string, unknown>;
}

/** Texts that the config adds to the built-in rules (AC-1308.2). */
export interface OutcomeRules {
  /** A text of the error that means a login problem. */
  authPatterns: readonly RegExp[];
  /** A text of the error that means a short problem of the service. */
  transientPatterns: readonly RegExp[];
}

const NO_RULES: OutcomeRules = { authPatterns: [], transientPatterns: [] };

export type Decision = { outcome: Omit<AgentRunOutcome, 'logFile'> } | { error: RunError };

const AUTH_PATTERN = /not logged in|log ?in required|authentication (?:required|failed|error)|agent login|cursor-agent login|invalid api key|api key is invalid|unauthori[sz]ed/i;
/** The CLI text for a model that does not exist (CLI 2026.12.10). Only a change of the config helps. */
const MODEL_PATTERN = /cannot use this model/i;
const TRANSIENT_PATTERN = /rate limit|too many requests|overloaded|temporarily unavailable|timed out/i;
/** A network problem: the service cannot be reached or closed the connection. The same texts as in `claude-code` and `pi` (AC-1301.8). */
const NETWORK_PATTERN = /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|CLOSED))\b|connection refused|unable to connect|can't reach the api|fetch failed|socket hang up|other side closed/i;

function common(summary: StreamSummary): Pick<AgentRunOutcome, 'sessionId'> {
  return summary.sessionId === undefined ? {} : { sessionId: summary.sessionId };
}

/** Maps an error text to an `OrchError` kind, or `undefined` when it is a plain failure. */
function classifyText(text: string, status: number | undefined, rules: OutcomeRules): RunError | undefined {
  if (MODEL_PATTERN.test(text)) {
    return { kind: 'permanent', message: `Cursor CLI model problem: ${text.slice(0, 300)}`, details: {} };
  }
  if (status === 401 || status === 403 || AUTH_PATTERN.test(text) || rules.authPatterns.some((pattern) => pattern.test(text))) {
    return { kind: 'permanent', message: `Cursor CLI login problem: ${text.slice(0, 300)}`, details: status === undefined ? {} : { status } };
  }
  if ((status !== undefined && (status === 429 || status >= 500)) || TRANSIENT_PATTERN.test(text) || NETWORK_PATTERN.test(text) || rules.transientPatterns.some((pattern) => pattern.test(text))) {
    return { kind: 'transient', message: `Cursor CLI service error: ${text.slice(0, 300)}`, details: status === undefined ? {} : { status } };
  }
  return undefined;
}

function early(done: Finished): Decision | undefined {
  const { summary } = done;
  if (done.stalled === true) return { outcome: { status: 'stalled', message: 'no output for too long', ...common(summary) } };
  if (done.timedOut) return { outcome: { status: 'timeout', message: 'time limit reached', ...common(summary) } };
  if (done.aborted) return { outcome: { status: 'failed', message: 'the run was stopped', ...common(summary) } };
  return undefined;
}

/** Maps the facts of a finished process to an outcome or an error (AC-1303.1, AC-1307.1). `rules` adds texts from the config (AC-1308.2). Pure. */
export function decideOutcome(done: Finished, rules: OutcomeRules = NO_RULES): Decision {
  const first = early(done);
  if (first !== undefined) return first;
  const { summary, exitCode } = done;
  if (summary.hasResult && summary.isError === true) {
    const text = (summary.resultText ?? '').trim();
    const error = classifyText(text, summary.apiStatus, rules);
    if (error !== undefined) return { error };
    return { outcome: { status: 'failed', message: `${summary.resultSubtype ?? 'error'}: ${text === '' ? 'no text' : text.slice(0, 300)}`, ...common(summary) } };
  }
  if (summary.hasResult && exitCode === 0) return { outcome: { status: 'completed', ...common(summary) } };
  if (exitCode !== 0) {
    const tail = done.lastErrorLine ?? '';
    const error = classifyText(tail, httpStatusOf(tail), rules);
    if (error !== undefined) return { error };
    return { outcome: { status: 'crashed', message: `the Cursor CLI exited with exit code ${String(exitCode)}${tail === '' ? '' : `: ${tail.slice(0, 200)}`}`, ...common(summary) } };
  }
  return { outcome: { status: 'failed', message: 'the Cursor CLI ended without a result event', ...common(summary) } };
}

/** Masks the texts of a finished run that `decideOutcome` cuts to a short message, so no cut can divide a secret (AC-804.5). */
export function maskFinished(done: Finished, ctx: Pick<ModuleContext, 'mask'>): Finished {
  const mask = (text: string): string => ctx.mask?.(text) ?? text;
  const { summary } = done;
  const masked = {
    ...summary,
    ...(summary.resultText === undefined ? {} : { resultText: mask(summary.resultText) }),
  };
  return { ...done, summary: masked, ...(done.lastErrorLine === undefined ? {} : { lastErrorLine: mask(done.lastErrorLine) }) };
}
