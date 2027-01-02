import type { AgentUsage } from '@railhand/core-api';

/** What the runner needs from the stream-json output of one `claude` call. */
export interface StreamSummary {
  /** The session ID of the `init` event, else of the `result` event. */
  sessionId?: string;
  /** The skill names of the `init` event. `undefined` when there is no `init` event. */
  skills?: string[];
  hasResult: boolean;
  isError?: boolean;
  resultSubtype?: string;
  resultText?: string;
  costUsd?: number;
  turns?: number;
  /** The tokens of the whole run, from `usage` of the last `result` event. Not set when the event has no usable numbers. */
  usage?: AgentUsage;
  /** The HTTP status found in an API error text of the result. */
  apiStatus?: number;
  /** Tool names that the result lists as denied. */
  permissionDenials: string[];
  /** Set when the stream shows a permission request or a question to the user (AC-1301.5). */
  waiting?: { kind: 'permission' | 'question'; detail: string };
  /** Number of lines that are not a JSON object. */
  badLines: number;
}

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** The blocks of `message.content` of an `assistant` or `user` event. The content of the prompt can be a text, which has no blocks. */
function contentBlocks(event: Json): Json[] {
  const content = asObject(event.message)?.content;
  return Array.isArray(content) ? content.map(asObject).filter((block) => block !== undefined) : [];
}

/** The tokens of a `result` event. `input_tokens` and `output_tokens` are needed. A cache value that is not a count is left out. */
function usageOf(value: unknown): AgentUsage | undefined {
  const usage = asObject(value);
  const inputTokens = count(usage?.input_tokens);
  const outputTokens = count(usage?.output_tokens);
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  const cacheReadTokens = count(usage?.cache_read_input_tokens);
  const cacheWriteTokens = count(usage?.cache_creation_input_tokens);
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
  };
}

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
}

/** The texts of the `errors` list of an error result, joined into one text. `undefined` when there is none. */
function errorsText(value: unknown): string | undefined {
  const texts = stringList(value) ?? [];
  return texts.length === 0 ? undefined : texts.join(' ');
}

/** Reads the stream line by line. The same class serves the live checks of the runner and `parseStream`. */
export class StreamParser {
  private readonly state: StreamSummary = { hasResult: false, permissionDenials: [], badLines: 0 };
  private initSession: string | undefined;
  private resultSession: string | undefined;
  /** The tool calls that run now. The value is the ID of the subagent call that made the call, when a subagent made it. */
  private readonly running = new Map<string, string | undefined>();

  /** Reads one line. A line that is not a JSON object is counted and skipped. */
  push(line: string): void {
    let event: Json | undefined;
    try {
      event = asObject(JSON.parse(line));
    } catch {
      event = undefined;
    }
    if (event === undefined) {
      this.state.badLines += 1;
      return;
    }
    switch (event.type) {
      case 'system':
        this.readSystem(event);
        break;
      case 'assistant':
        this.readAssistant(event);
        break;
      case 'user':
        this.readToolResults(event);
        break;
      case 'control_request':
        this.readControlRequest(event);
        break;
      case 'result':
        this.readResult(event);
        break;
      default:
        break;
    }
  }

  /** True while a tool call started and did not end. The CLI prints nothing for a command that is silent (AC-1307.8). */
  toolRunning(): boolean {
    return this.running.size > 0;
  }

  /** The values found so far. */
  summary(): StreamSummary {
    const sessionId = this.initSession ?? this.resultSession;
    return { ...this.state, ...(sessionId === undefined ? {} : { sessionId }) };
  }

  private readSystem(event: Json): void {
    if (event.subtype !== 'init') return;
    this.initSession = asString(event.session_id) ?? this.initSession;
    const skills = stringList(event.skills) ?? stringList(event.slash_commands);
    this.state.skills = skills ?? [];
  }

  private readAssistant(event: Json): void {
    for (const item of contentBlocks(event)) {
      if (item.type !== 'tool_use') continue;
      const id = asString(item.id);
      if (id !== undefined) this.running.set(id, asString(event.parent_tool_use_id));
      if (item.name === 'AskUserQuestion') this.state.waiting ??= { kind: 'question', detail: 'the agent asked the user a question' };
    }
  }

  /** Ends the calls of the `tool_result` blocks. A subagent call that ends also ends each of its calls that had no result (AC-1307.9). */
  private readToolResults(event: Json): void {
    for (const item of contentBlocks(event)) {
      const id = item.type === 'tool_result' ? asString(item.tool_use_id) : undefined;
      if (id === undefined) continue;
      this.running.delete(id);
      for (const [call, parent] of this.running) {
        if (parent === id) this.running.delete(call);
      }
    }
  }

  private readControlRequest(event: Json): void {
    const request = asObject(event.request);
    if (request?.subtype !== 'can_use_tool') return;
    const tool = asString(request.tool_name) ?? 'a tool';
    this.state.waiting ??= { kind: 'permission', detail: `permission request for ${tool}` };
  }

  private readResult(event: Json): void {
    this.state.hasResult = true;
    // The run is over, also for a call that got no `tool_result`, for example at the budget limit (AC-1307.9).
    this.running.clear();
    this.resultSession = asString(event.session_id) ?? this.resultSession;
    delete this.state.isError;
    delete this.state.resultSubtype;
    delete this.state.resultText;
    delete this.state.costUsd;
    delete this.state.turns;
    delete this.state.usage;
    delete this.state.apiStatus;
    if (typeof event.is_error === 'boolean') this.state.isError = event.is_error;
    const subtype = asString(event.subtype);
    if (subtype !== undefined) this.state.resultSubtype = subtype;
    // An error result of the CLI 2.1.331 has no `result` text. It has `errors`, a list of texts, for example "Reached maximum budget ($1)".
    const text = asString(event.result) ?? errorsText(event.errors);
    if (text !== undefined) {
      this.state.resultText = text;
      const status = /API Error:?\s*(\d{3})/i.exec(text)?.[1];
      if (status !== undefined) this.state.apiStatus = Number(status);
    }
    // The CLI 2.1.331 also gives the HTTP status of an API error as a number.
    const apiStatus = asNumber(event.api_error_status);
    if (apiStatus !== undefined) this.state.apiStatus = apiStatus;
    const cost = asNumber(event.total_cost_usd);
    if (cost !== undefined) this.state.costUsd = cost;
    const turns = asNumber(event.num_turns);
    if (turns !== undefined) this.state.turns = turns;
    // `usage` of the result is the total of all turns. The sums of the assistant messages of the recorded runs have the same input and cache numbers.
    const usage = usageOf(event.usage);
    if (usage !== undefined) this.state.usage = usage;
    const denials = event.permission_denials;
    this.state.permissionDenials = Array.isArray(denials)
      ? denials.map((entry) => asString(asObject(entry)?.tool_name)).filter((name): name is string => name !== undefined)
      : [];
  }
}

/** Reads all lines of a stream (AC-1301.3). Pure. */
export function parseStream(lines: string[]): StreamSummary {
  const parser = new StreamParser();
  for (const line of lines) parser.push(line);
  return parser.summary();
}
