/** What the runner needs from the stream-json output of one Cursor CLI call. */
export interface StreamSummary {
  /** The session ID of the `system` `init` event, else of the `result` event. */
  sessionId?: string;
  /** The model name of the `init` event. */
  model?: string;
  hasResult: boolean;
  isError?: boolean;
  resultSubtype?: string;
  resultText?: string;
  /** The HTTP status found in the text of an error result. */
  apiStatus?: number;
  /** Number of `tool_call` events with subtype `started`. */
  toolCalls: number;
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

/**
 * The HTTP error status that a text names as a status, for example `status code 429`, `HTTP 503` or `API Error: 502`.
 * Only punctuation, spaces and the word `code` may stand before the number, so `line 512` does not count.
 */
export function httpStatusOf(text: string): number | undefined {
  const status = /\b(?:status|error|http)(?:[ _-]?code)?(?:\/\d(?:\.\d)?)?[\s:="']*([45]\d\d)\b/i.exec(text)?.[1];
  return status === undefined ? undefined : Number(status);
}

/** Reads the stream line by line. The same class serves the live checks of the runner and `parseStream`. */
export class StreamParser {
  private readonly state: StreamSummary = { hasResult: false, toolCalls: 0, badLines: 0 };
  private initSession: string | undefined;
  private resultSession: string | undefined;
  /** The `call_id` of each tool call that runs now. */
  private readonly running = new Set<string>();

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
      case 'tool_call':
        this.readToolCall(event);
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
    const model = asString(event.model);
    if (model !== undefined) this.state.model = model;
  }

  private readToolCall(event: Json): void {
    const id = asString(event.call_id);
    if (event.subtype === 'started') {
      this.state.toolCalls += 1;
      if (id !== undefined) this.running.add(id);
    } else if (event.subtype === 'completed' && id !== undefined) {
      this.running.delete(id);
    }
  }

  private readResult(event: Json): void {
    this.state.hasResult = true;
    // The run is over, also for a call that got no `completed` event (AC-1307.9).
    this.running.clear();
    this.resultSession = asString(event.session_id) ?? this.resultSession;
    delete this.state.isError;
    delete this.state.resultSubtype;
    delete this.state.resultText;
    delete this.state.apiStatus;
    if (typeof event.is_error === 'boolean') this.state.isError = event.is_error;
    const subtype = asString(event.subtype);
    if (subtype !== undefined) this.state.resultSubtype = subtype;
    const text = asString(event.result);
    if (text === undefined) return;
    this.state.resultText = text;
    const status = httpStatusOf(text);
    if (status !== undefined) this.state.apiStatus = status;
  }
}

/** Reads all lines of a stream. Pure. */
export function parseStream(lines: string[]): StreamSummary {
  const parser = new StreamParser();
  for (const line of lines) parser.push(line);
  return parser.summary();
}
