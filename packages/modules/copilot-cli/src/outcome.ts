import type { AgentRunOutcome, ErrorKind, ModuleContext } from '@railhand/core-api';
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
  /** True when the run folder has `result.json` after the run. */
  wroteResult?: boolean;
  /** The last lines that the process wrote to stderr, joined with a space. */
  lastErrorLine?: string;
  /** The stderr line in which the CLI refuses the account. More lines explain it, so the last lines can miss it. */
  refusal?: string;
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

type Decision = { outcome: Omit<AgentRunOutcome, 'logFile'> } | { error: RunError };

const AUTH_PATTERN = /not logged in|no authentication|copilot login|\/login|authentication (?:failed|required)|bad credentials|unauthorized/i;
/**
 * The CLI refuses the account by policy: no license, a rule of the organization, or a proxy that answers in place of GitHub
 * (AC-1304.12). A new try gives the same answer.
 */
export const REFUSAL_PATTERN = /access denied by (?:copilot )?policy/i;
/** The CLI text when the model ends a run with no final answer. The CLI exits with 1, but the work and `result.json` are done (AC-1304.3). */
const EMPTY_ANSWER_PATTERN = /model returned an empty response/i;
/**
 * The CLI text when the model of the config does not exist or the plan has no access to it. Only a change of the config helps, so it is permanent.
 * The words must say that the model itself is missing, so "model ... unknown error" does not match.
 */
const MODEL_PATTERN = /model\b[^;\n]{0,80}?\b(?:is not available|not found|does not exist|is unknown)\b|\bunknown model\b/i;
const TRANSIENT_PATTERN = /rate[_ -]?limit|overloaded|temporarily unavailable/i;
/** A network problem: the service cannot be reached or is too slow. The same texts as in the other agent modules (AC-1301.8). */
const NETWORK_PATTERN = /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|CLOSED))\b|connection refused|unable to connect|can't reach the api|fetch failed|socket hang up|other side closed|request timed out/i;

function common(summary: StreamSummary): Pick<AgentRunOutcome, 'sessionId' | 'turns'> {
  return {
    ...(summary.sessionId === undefined ? {} : { sessionId: summary.sessionId }),
    ...(summary.turns === undefined ? {} : { turns: summary.turns }),
  };
}

function waiting(summary: StreamSummary, detail: string): Decision {
  return { outcome: { status: 'waiting-for-input', message: detail, ...common(summary) } };
}

function early(done: Finished): Decision | undefined {
  const { summary } = done;
  if (summary.waiting !== undefined) return waiting(summary, summary.waiting.detail);
  if (done.stalled === true) {
    if (summary.pendingPermission !== undefined) return waiting(summary, `permission request for ${summary.pendingPermission}`);
    return { outcome: { status: 'stalled', message: 'no output for too long', ...common(summary) } };
  }
  if (done.timedOut) return { outcome: { status: 'timeout', message: 'time limit reached', ...common(summary) } };
  if (done.aborted) return { outcome: { status: 'failed', message: 'the run was stopped', ...common(summary) } };
  return undefined;
}

/** True for status 429, a status of 500 or more, a rate limit or network text, or a text that the config names as a short problem. */
function isTransient(text: string, status: number | undefined, rules: OutcomeRules): boolean {
  return (status !== undefined && (status === 429 || status >= 500)) || TRANSIENT_PATTERN.test(text) || NETWORK_PATTERN.test(text) || rules.transientPatterns.some((pattern) => pattern.test(text));
}

/** True for a built-in login or refusal text, or a text that the config names as a login problem. */
function isLoginText(text: string, rules: OutcomeRules): boolean {
  return AUTH_PATTERN.test(text) || REFUSAL_PATTERN.test(text) || rules.authPatterns.some((pattern) => pattern.test(text));
}

function refused(line: string): Decision {
  const message = `Copilot login problem: ${line.slice(0, 300)}. Check that the account has a Copilot license, that the organization allows the CLI, and that a run gets your proxy variables (agent.buildCredentials)`;
  return { error: { kind: 'permanent', message, details: {} } };
}

function classifyError(summary: StreamSummary, error: NonNullable<StreamSummary['error']>, rules: OutcomeRules): Decision {
  const { status, type, message } = error;
  const full = `${type}: ${message}`;
  // The rules read the whole text. Only the message of the result is cut.
  const text = full.slice(0, 300);
  if (isTransient(full, status, rules)) {
    return { error: { kind: 'transient', message: `Copilot API error${status === undefined ? '' : ` ${String(status)}`}: ${text}`, details: { ...(status === undefined ? {} : { status }) } } };
  }
  if (status === 401 || status === 403 || isLoginText(full, rules)) {
    return { error: { kind: 'permanent', message: `Copilot login problem: ${text}`, details: { ...(status === undefined ? {} : { status }) } } };
  }
  if (MODEL_PATTERN.test(full)) {
    return { error: { kind: 'permanent', message: `Copilot model problem: ${text}`, details: {} } };
  }
  return { outcome: { status: 'failed', message: text, ...common(summary) } };
}

function completed(summary: StreamSummary): Decision {
  const denied = summary.deniedTools.length > 0 ? `tools denied by the CLI: ${summary.deniedTools.join(', ')}` : undefined;
  return { outcome: { status: 'completed', ...(denied === undefined ? {} : { message: denied }), ...common(summary) } };
}

function classifyStderr(text: string, rules: OutcomeRules): Decision | undefined {
  const cut = text.slice(0, 300);
  if (isTransient(text, undefined, rules)) return { error: { kind: 'transient', message: `Copilot API error: ${cut}`, details: {} } };
  if (isLoginText(text, rules)) return { error: { kind: 'permanent', message: `Copilot login problem: ${cut}`, details: {} } };
  if (MODEL_PATTERN.test(text)) return { error: { kind: 'permanent', message: `Copilot model problem: ${cut}`, details: {} } };
  return undefined;
}

function failedRun(done: Finished, rules: OutcomeRules): Decision {
  const { summary, exitCode } = done;
  if (done.refusal !== undefined) return refused(done.refusal);
  if (summary.pendingPermission !== undefined && summary.error === undefined) return waiting(summary, `permission request for ${summary.pendingPermission}`);
  if (summary.error !== undefined) return classifyError(summary, summary.error, rules);
  if (done.lastErrorLine !== undefined) {
    const known = classifyStderr(done.lastErrorLine, rules);
    if (known !== undefined) return known;
  }
  if (exitCode === 1 && summary.hasResult && done.lastErrorLine !== undefined && EMPTY_ANSWER_PATTERN.test(done.lastErrorLine)) {
    return { outcome: { status: 'completed', message: 'the model gave an empty final answer, the engine checks result.json', ...common(summary) } };
  }
  if (exitCode !== 0) {
    const tail = done.lastErrorLine === undefined ? '' : `: ${done.lastErrorLine.slice(0, 200)}`;
    return { outcome: { status: 'crashed', message: `copilot exited with exit code ${String(exitCode)}${tail}`, ...common(summary) } };
  }
  if (!summary.hasResult) return { outcome: { status: 'failed', message: 'copilot ended without a result event', ...common(summary) } };
  return { outcome: { status: 'failed', message: `copilot reported exit code ${String(summary.resultExitCode)}`, ...common(summary) } };
}

/**
 * The CLI reached `--max-ai-credits` (AC-1304.11). Near the limit it turns the tools off, and it ends with exit code 0, so the run looks
 * good. Without a result the work is not done, and a new try would reach the same limit, so only a change of the config helps.
 */
function reachedLimit(done: Finished, text: string): Decision {
  if (done.wroteResult === true) {
    return { outcome: { status: 'completed', message: 'the run reached the AI credit limit, the engine checks result.json', ...common(done.summary) } };
  }
  const message = `Copilot reached the AI credit limit of the run before it wrote result.json. Raise agent.maxCostUsd, which sets --max-ai-credits, or make the task smaller. The CLI says: ${text.slice(0, 300)}`;
  return { error: { kind: 'permanent', message, details: {} } };
}

/** Maps the facts of a finished process to an outcome or an error (AC-1304.13). `rules` adds texts from the config (AC-1308.2). Pure. */
export function decideOutcome(done: Finished, rules: OutcomeRules = NO_RULES): Decision {
  const first = early(done);
  if (first !== undefined) return first;
  const { summary, exitCode } = done;
  if (summary.creditLimit !== undefined) return reachedLimit(done, summary.creditLimit);
  const reported = summary.resultExitCode ?? 0;
  if (summary.hasResult && exitCode === 0 && reported === 0) return completed(summary);
  return failedRun(done, rules);
}

/** Masks the texts of a finished run that `decideOutcome` cuts to a short message, so no cut can divide a secret (AC-804.5). */
export function maskFinished(done: Finished, ctx: Pick<ModuleContext, 'mask'>): Finished {
  const mask = (text: string): string => ctx.mask?.(text) ?? text;
  const { summary } = done;
  const masked = {
    ...summary,
    ...(summary.error === undefined ? {} : { error: { ...summary.error, message: mask(summary.error.message) } }),
    ...(summary.creditLimit === undefined ? {} : { creditLimit: mask(summary.creditLimit) }),
  };
  const lines = {
    ...(done.lastErrorLine === undefined ? {} : { lastErrorLine: mask(done.lastErrorLine) }),
    ...(done.refusal === undefined ? {} : { refusal: mask(done.refusal) }),
  };
  return { ...done, summary: masked, ...lines };
}
