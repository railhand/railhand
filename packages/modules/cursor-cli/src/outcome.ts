import type { AgentRunOutcome, ErrorKind } from '@railhand/core-api';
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
  /** The last line that the process wrote to stderr. */
  lastErrorLine?: string;
}

/** An error that the runner throws as an `OrchError`. */
interface RunError {
  kind: ErrorKind;
  message: string;
  details: Record<string, unknown>;
}

export type Decision = { outcome: Omit<AgentRunOutcome, 'logFile'> } | { error: RunError };

const AUTH_PATTERN = /not logged in|log ?in required|authentication (?:required|failed|error)|agent login|cursor-agent login|invalid api key|unauthori[sz]ed/i;
const TRANSIENT_PATTERN = /rate limit|too many requests|overloaded|temporarily unavailable|timed out|econnreset|etimedout/i;

function common(summary: StreamSummary): Pick<AgentRunOutcome, 'sessionId'> {
  return summary.sessionId === undefined ? {} : { sessionId: summary.sessionId };
}

/** Maps an error text to an `OrchError` kind, or `undefined` when it is a plain failure. */
function classifyText(text: string, status: number | undefined): RunError | undefined {
  if (status === 401 || status === 403 || AUTH_PATTERN.test(text)) {
    return { kind: 'permanent', message: `Cursor CLI login problem: ${text.slice(0, 300)}`, details: status === undefined ? {} : { status } };
  }
  if ((status !== undefined && (status === 429 || status >= 500)) || TRANSIENT_PATTERN.test(text)) {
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

/** Maps the facts of a finished process to an outcome or an error (AC-1303.1, AC-1307.1). Pure. */
export function decideOutcome(done: Finished): Decision {
  const first = early(done);
  if (first !== undefined) return first;
  const { summary, exitCode } = done;
  if (summary.hasResult && summary.isError === true) {
    const text = (summary.resultText ?? '').trim();
    const error = classifyText(text, summary.apiStatus);
    if (error !== undefined) return { error };
    return { outcome: { status: 'failed', message: `${summary.resultSubtype ?? 'error'}: ${text === '' ? 'no text' : text.slice(0, 300)}`, ...common(summary) } };
  }
  if (summary.hasResult && exitCode === 0) return { outcome: { status: 'completed', ...common(summary) } };
  if (exitCode !== 0) {
    const tail = done.lastErrorLine ?? '';
    const error = classifyText(tail, undefined);
    if (error !== undefined) return { error };
    return { outcome: { status: 'crashed', message: `the Cursor CLI exited with exit code ${String(exitCode)}${tail === '' ? '' : `: ${tail.slice(0, 200)}`}`, ...common(summary) } };
  }
  return { outcome: { status: 'failed', message: 'the Cursor CLI ended without a result event', ...common(summary) } };
}
