import type { AgentRunOutcome, ErrorKind, ModuleContext } from '@railhand/core-api';
import { missingSkills } from './skills.ts';
import type { StreamSummary } from './stream.ts';

/** The facts of a finished process. */
export interface Finished {
  summary: StreamSummary;
  exitCode: number;
  timedOut: boolean;
  /** True when the signal of the engine was aborted. */
  aborted: boolean;
  /** True when `exec` stopped the process because it wrote nothing for too long. */
  stalled?: boolean;
  expectedSkills: string[];
  /** The last lines that the process wrote to stderr, joined with a space. */
  lastErrorLine?: string;
}

/** An error that the runner throws as an `OrchError` (AC-1301.6). */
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

type Decision = { outcome: Omit<AgentRunOutcome, 'logFile'> } | { error: RunError };

/** A login problem. A bare 401 or 403 in the text is not enough: only `API Error: 401` or `API Error: 403` counts. */
const AUTH_PATTERN = /invalid api key|please run \/login|authentication_error|oauth token has expired|not logged in|api error:? \(?40[13]\b/i;

/** The cost and the turns of a run that ends in an error. The outcome cannot carry them, so they go into the error details (D-12). */
function spent(summary: StreamSummary): Record<string, unknown> {
  return {
    ...(summary.costUsd === undefined ? {} : { costUsd: summary.costUsd }),
    ...(summary.turns === undefined ? {} : { turns: summary.turns }),
  };
}

/** A network problem: the server is stopped, restarting or too slow, or the name does not resolve (AC-1301.8). The status is missing in these texts. */
const NETWORK_PATTERN = /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|CLOSED))\b|connection refused|unable to connect|can't reach the api|fetch failed|socket hang up|other side closed|request timed out/i;

/** True for status 429, a status of 500 or more, a network problem, or a text that the config names as a short problem of the service. */
function isTransient(text: string, status: number | undefined, rules: OutcomeRules): boolean {
  return (status !== undefined && (status === 429 || status >= 500)) || NETWORK_PATTERN.test(text) || rules.transientPatterns.some((pattern) => pattern.test(text));
}

/** True for status 401 or 403, a built-in login text, or a text that the config names as a login problem. */
function isLoginProblem(text: string, status: number | undefined, rules: OutcomeRules): boolean {
  return status === 401 || status === 403 || AUTH_PATTERN.test(text) || rules.authPatterns.some((pattern) => pattern.test(text));
}

/** Maps a known error text to an `OrchError` (API, network, login or config pattern), or `undefined`. */
function classifyKnownError(text: string, status: number | undefined, summary: StreamSummary, rules: OutcomeRules): Decision | undefined {
  if (isTransient(text, status, rules)) {
    return { error: { kind: 'transient', message: `Claude Code API error${status === undefined ? '' : ` ${String(status)}`}: ${text.slice(0, 300)}`, details: { ...(status === undefined ? {} : { status }), ...spent(summary) } } };
  }
  if (isLoginProblem(text, status, rules)) {
    return { error: { kind: 'permanent', message: `Claude Code login or API key problem: ${text.slice(0, 300)}`, details: { ...(status === undefined ? {} : { status }), ...spent(summary) } } };
  }
  return undefined;
}

/** An error `result` event. An API or login error is thrown. Any other error is `crashed` with a non-zero exit code (AC-1301.6) and `failed` with exit code 0. */
function classifyError(summary: StreamSummary, exitCode: number, rules: OutcomeRules): Decision {
  const text = (summary.resultText ?? '').trim();
  const known = classifyKnownError(text, summary.apiStatus, summary, rules);
  if (known !== undefined) return known;
  const reason = text === '' ? (summary.resultSubtype ?? 'error') : text.slice(0, 300);
  const message = `${summary.resultSubtype ?? 'error'}: ${reason}`;
  if (exitCode !== 0) return { outcome: { status: 'crashed', message: `claude exited with exit code ${String(exitCode)}, ${message}`, ...common(summary) } };
  return { outcome: { status: 'failed', message, ...common(summary) } };
}

function common(summary: StreamSummary): Pick<AgentRunOutcome, 'sessionId' | 'costUsd' | 'turns' | 'usage'> {
  return {
    ...(summary.usage === undefined ? {} : { usage: summary.usage }),
    ...(summary.sessionId === undefined ? {} : { sessionId: summary.sessionId }),
    ...(summary.costUsd === undefined ? {} : { costUsd: summary.costUsd }),
    ...(summary.turns === undefined ? {} : { turns: summary.turns }),
  };
}

function early(done: Finished): Decision | undefined {
  const { summary } = done;
  const missing = summary.skills === undefined ? [] : missingSkills(done.expectedSkills, summary.skills);
  if (missing.length > 0) {
    return { outcome: { status: 'failed', message: `skills not loaded: ${missing.join(', ')}`, ...common(summary) } };
  }
  if (summary.waiting !== undefined) {
    return { outcome: { status: 'waiting-for-input', message: summary.waiting.detail, ...common(summary) } };
  }
  if (done.stalled === true) return { outcome: { status: 'stalled', message: 'no output for too long', ...common(summary) } };
  if (done.timedOut) return { outcome: { status: 'timeout', message: 'time limit reached', ...common(summary) } };
  if (done.aborted) return { outcome: { status: 'failed', message: 'the run was stopped', ...common(summary) } };
  return undefined;
}

/** Maps the facts of a finished process to an outcome or an error (AC-1301.4 to AC-1301.6). `rules` adds texts from the config (AC-1308.2). Pure. */
export function decideOutcome(done: Finished, rules: OutcomeRules = NO_RULES): Decision {
  const first = early(done);
  if (first !== undefined) return first;
  const { summary, exitCode } = done;
  if (summary.hasResult && summary.isError === true) return classifyError(summary, exitCode, rules);
  if (summary.hasResult && exitCode === 0) {
    const denied = summary.permissionDenials.length > 0 ? `tools denied by dontAsk: ${[...new Set(summary.permissionDenials)].join(', ')}` : undefined;
    return { outcome: { status: 'completed', ...(denied === undefined ? {} : { message: denied }), ...common(summary) } };
  }
  if (exitCode !== 0) {
    if (done.lastErrorLine !== undefined) {
      const known = classifyKnownError(done.lastErrorLine, undefined, summary, rules);
      if (known !== undefined) return known;
    }
    const tail = done.lastErrorLine === undefined ? '' : `: ${done.lastErrorLine.slice(0, 200)}`;
    return { outcome: { status: 'crashed', message: `claude exited with exit code ${String(exitCode)}${tail}`, ...common(summary) } };
  }
  return { outcome: { status: 'failed', message: 'claude ended without a result event', ...common(summary) } };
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
