/** What the runner needs from the JSON lines output of one `copilot` call. */
export interface StreamSummary {
  /** The session ID of the `result` event. */
  sessionId?: string;
  hasResult: boolean;
  /** The `exitCode` of the `result` event. */
  resultExitCode?: number;
  /** Premium requests of the `result` usage. This is not a cost in USD (D-12). */
  premiumRequests?: number;
  /** Number of turns: `assistant.turn_start` events, else `assistant.message` events. `undefined` for none. */
  turns?: number;
  /** The last `session.error` event. */
  error?: { type: string; message: string; status?: number };
  /** The text of the CLI when the run reached `--max-ai-credits`. */
  creditLimit?: string;
  /** Set when the agent asked the user a question. */
  waiting?: { kind: 'question'; detail: string };
  /** A permission request that has no answer yet, as `<kind>: <text>`. */
  pendingPermission?: string;
  /** Kinds of the permissions that the CLI denied. */
  deniedTools: string[];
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

interface OpenPermission {
  kind: string;
  text: string;
}

/** Reads the output line by line. The same class serves the live checks of the runner and `parseStream`. */
export class StreamParser {
  private readonly state: StreamSummary = { hasResult: false, deniedTools: [], badLines: 0 };
  private turnStarts = 0;
  private messages = 0;
  private readonly open = new Map<string, OpenPermission>();
  /** The `toolCallId` of each tool call that runs now. */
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
    const data = asObject(event.data) ?? {};
    this.trackTool(event.type, data);
    switch (event.type) {
      case 'assistant.turn_start':
        this.turnStarts += 1;
        break;
      case 'assistant.message':
        this.messages += 1;
        break;
      case 'session.error':
        this.readError(data);
        break;
      case 'session.warning':
        this.readWarning(data);
        break;
      case 'user_input.requested':
        this.state.waiting ??= { kind: 'question', detail: asString(data.question) ?? 'the agent asked the user a question' };
        break;
      case 'permission.requested':
        this.readPermissionRequest(data);
        break;
      case 'permission.completed':
        this.readPermissionAnswer(data);
        break;
      case 'tool.execution_complete':
        this.readToolResult(data);
        break;
      case 'result':
        this.readResult(event);
        break;
      default:
        break;
    }
  }

  /**
   * True while a tool call started and did not end. The CLI prints nothing for a command that is silent (AC-1307.8).
   * A run that waits for the answer to a permission request does not run a tool, so the stall time must count (AC-1304.13).
   */
  toolRunning(): boolean {
    return this.running.size > 0 && this.open.size === 0;
  }

  /** The values found so far. */
  summary(): StreamSummary {
    const turns = this.turnStarts > 0 ? this.turnStarts : this.messages;
    const pending = [...this.open.values()][0];
    return {
      ...this.state,
      deniedTools: [...this.state.deniedTools],
      ...(turns > 0 ? { turns } : {}),
      ...(pending === undefined ? {} : { pendingPermission: `${pending.kind}: ${pending.text}` }),
    };
  }

  private trackTool(type: unknown, data: Json): void {
    const id = asString(data.toolCallId);
    if (id === undefined) return;
    if (type === 'tool.execution_start') this.running.add(id);
    else if (type === 'tool.execution_complete') this.running.delete(id);
  }

  private readError(data: Json): void {
    const status = asNumber(data.statusCode);
    this.state.error = {
      type: asString(data.errorType) ?? 'error',
      message: asString(data.message) ?? 'unknown error',
      ...(status === undefined ? {} : { status }),
    };
  }

  /** The only sign of the CLI 1.0.129 that the run reached its credit limit. The run still ends with exit code 0. */
  private readWarning(data: Json): void {
    if (data.warningType === 'session_limits') this.state.creditLimit = asString(data.message) ?? 'the session limit was reached';
  }

  private readPermissionRequest(data: Json): void {
    const request = asObject(data.permissionRequest) ?? {};
    const id = asString(data.requestId) ?? `request-${String(this.open.size)}`;
    const kind = asString(request.kind) ?? 'tool';
    const text = asString(request.fullCommandText) ?? asString(request.intention) ?? kind;
    this.open.set(id, { kind, text });
  }

  private readPermissionAnswer(data: Json): void {
    const id = asString(data.requestId);
    const request = id === undefined ? undefined : this.open.get(id);
    if (id !== undefined) this.open.delete(id);
    const answer = asString(asObject(data.result)?.kind) ?? '';
    if (request !== undefined && answer.startsWith('denied') && !this.state.deniedTools.includes(request.kind)) {
      this.state.deniedTools.push(request.kind);
    }
  }

  /**
   * A tool that a rule of the CLI denied in a run without questions (CLI 1.0.122). The CLI sends no permission events then.
   * The event `tool.execution_complete` has `success: false` and the text "Permission to run this tool was denied due to the following rules: `shell`".
   */
  private readToolResult(data: Json): void {
    if (data.success !== false) return;
    const text = asString(asObject(data.error)?.message) ?? '';
    const rule = /denied due to the following rules:\s*`([^`]+)`/i.exec(text)?.[1];
    if (rule !== undefined && !this.state.deniedTools.includes(rule)) this.state.deniedTools.push(rule);
  }

  private readResult(event: Json): void {
    this.state.hasResult = true;
    // The run is over, also for a call that got no `tool.execution_complete` event (AC-1307.9).
    this.running.clear();
    const sessionId = asString(event.sessionId);
    if (sessionId !== undefined) this.state.sessionId = sessionId;
    const exitCode = asNumber(event.exitCode);
    if (exitCode !== undefined) this.state.resultExitCode = exitCode;
    const premium = asNumber(asObject(event.usage)?.premiumRequests);
    if (premium !== undefined) this.state.premiumRequests = premium;
  }
}

/** Reads all lines of an output (AC-1304.2). Pure. */
export function parseStream(lines: string[]): StreamSummary {
  const parser = new StreamParser();
  for (const line of lines) parser.push(line);
  return parser.summary();
}
