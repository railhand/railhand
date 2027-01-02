import type { AgentUsage } from '@railhand/core-api';

/** What the parser learned from the JSON lines of `pi --mode json` (AC-1313.1). */
export interface PiStreamSummary {
  sessionId?: string;
  /** The number of `turn_end` events. */
  turns: number;
  /** The number of `turn_start` events. */
  turnStarts: number;
  /** The sum of `message.usage.cost.total` of the assistant messages. */
  costUsd: number;
  /**
   * The sum of `message.usage` (`input`, `output`, `cacheRead`, `cacheWrite`) of the assistant messages. Each message is one request to
   * the model, so the values are not a running total. Not set when no message had usable numbers.
   */
  usage?: AgentUsage;
  /** The number of `message_end` events of an assistant message. */
  assistantMessages: number;
  /** The `stopReason` of the last assistant message. */
  lastStopReason?: string;
  /** The `errorMessage` of the last assistant message. */
  errorMessage?: string;
  /** The `finalError` of an `auto_retry_end` event that did not succeed. */
  finalError?: string;
  /** True when the last `agent_end` had no `willRetry: true`, so `pi` reached the end of the run. */
  agentEnd: boolean;
  /** The `aborted` value of `agent_settled`. */
  settledAborted?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The cost of one assistant message, or 0 when it has none. */
function costOf(message: Record<string, unknown>): number {
  const usage = message.usage;
  const cost = isRecord(usage) ? usage.cost : undefined;
  const total = isRecord(cost) ? cost.total : undefined;
  return typeof total === 'number' && Number.isFinite(total) ? total : 0;
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function add(left: number | undefined, right: number | undefined): number | undefined {
  return left === undefined && right === undefined ? undefined : (left ?? 0) + (right ?? 0);
}

/** The usage of one assistant message. It needs `input` and `output`, else it is `undefined`. A cache value that is not a count is left out. */
function usageOf(message: Record<string, unknown>): AgentUsage | undefined {
  const usage = isRecord(message.usage) ? message.usage : undefined;
  const inputTokens = count(usage?.input);
  const outputTokens = count(usage?.output);
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  const cacheReadTokens = count(usage?.cacheRead);
  const cacheWriteTokens = count(usage?.cacheWrite);
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
  };
}

/** Adds the usage of one message to the sum. A cache sum is set once any message has that value. */
function addUsage(sum: AgentUsage | undefined, one: AgentUsage): AgentUsage {
  const cacheReadTokens = add(sum?.cacheReadTokens, one.cacheReadTokens);
  const cacheWriteTokens = add(sum?.cacheWriteTokens, one.cacheWriteTokens);
  return {
    inputTokens: (sum?.inputTokens ?? 0) + one.inputTokens,
    outputTokens: (sum?.outputTokens ?? 0) + one.outputTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
  };
}

/** Reads the lines of `pi --mode json` one by one. A line that is not a JSON object is ignored. */
export class PiStreamParser {
  readonly #summary: PiStreamSummary = { turns: 0, turnStarts: 0, costUsd: 0, assistantMessages: 0, agentEnd: false };
  /** The IDs of the tool calls that run now. */
  readonly #running = new Set<string>();

  /** Adds one line. The caller splits at `\n` only, because a JSON text can hold U+2028 (AC-1310.4). */
  push(line: string): void {
    if (line.trim() === '') return;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(event)) return;
    this.#tool(event);
    this.#apply(event);
  }

  /** True while a tool call started and did not end. `pi` prints nothing for a command that is silent. */
  toolRunning(): boolean {
    return this.#running.size > 0;
  }

  #tool(event: Record<string, unknown>): void {
    const id = text(event.toolCallId);
    if (id === undefined) return;
    if (event.type === 'tool_execution_start') this.#running.add(id);
    else if (event.type === 'tool_execution_end') this.#running.delete(id);
  }

  #apply(event: Record<string, unknown>): void {
    const summary = this.#summary;
    switch (event.type) {
      case 'session': {
        const id = text(event.id);
        if (id !== undefined) summary.sessionId = id;
        break;
      }
      case 'turn_start':
        summary.turnStarts += 1;
        break;
      case 'turn_end':
        summary.turns += 1;
        break;
      case 'message_end':
        if (isRecord(event.message) && event.message.role === 'assistant') this.#assistant(event.message);
        break;
      case 'auto_retry_end':
        if (event.success === false) {
          const reason = text(event.finalError);
          if (reason !== undefined) summary.finalError = reason;
        } else if (event.success === true) {
          delete summary.finalError;
        }
        break;
      case 'agent_end':
        // `willRetry: true` means that `pi` retries the failed request by itself, so the run goes on (AC-1313.25). The error
        // text stays: it is the best explanation when the stream ends before the retry does.
        // No tool runs after `agent_end`, also not while `pi` waits to retry (AC-1307.9).
        this.#running.clear();
        summary.agentEnd = event.willRetry !== true;
        break;
      case 'agent_settled':
        if (typeof event.aborted === 'boolean') summary.settledAborted = event.aborted;
        break;
      default:
        break;
    }
  }

  #assistant(message: Record<string, unknown>): void {
    const summary = this.#summary;
    summary.assistantMessages += 1;
    summary.costUsd = Math.round((summary.costUsd + costOf(message)) * 1e9) / 1e9;
    const usage = usageOf(message);
    if (usage !== undefined) summary.usage = addUsage(summary.usage, usage);
    const reason = text(message.stopReason);
    if (reason === undefined) delete summary.lastStopReason;
    else summary.lastStopReason = reason;
    const error = text(message.errorMessage);
    if (error === undefined) delete summary.errorMessage;
    else summary.errorMessage = error;
  }

  /** A copy of what the parser knows so far. */
  summary(): PiStreamSummary {
    return { ...this.#summary };
  }
}

/** Parses all lines at once. */
export function parseStream(lines: readonly string[]): PiStreamSummary {
  const parser = new PiStreamParser();
  for (const line of lines) parser.push(line);
  return parser.summary();
}
