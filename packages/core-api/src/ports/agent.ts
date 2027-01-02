import type { ErrorKind, TrackerUser } from '../domain.ts';
import type { LocalModelApi, LocalModelTarget } from '../local-model.ts';
import type { LeadDecision, LeadDecisionAction } from '../schemas/lead-decision.ts';

/** What an agent module can do. */
export interface AgentCapabilities {
  webSearch: boolean;
  /** True when the module can run a chosen model. */
  model: boolean;
  /**
   * The effort levels that the module can pass to the agent, for example `low`, `medium` and `high`.
   * Without it (or empty) the module has no effort setting, and the engine passes none (D-63).
   */
  effortLevels?: readonly string[];
  /** The folder (relative to the run directory) where the module finds skills, or `false`. */
  skills: { dir: string } | false;
  /** True when the module reports the cost of a run (D-12). */
  costReport: boolean;
  /** The API that the module can use with a local server. Without it (or empty) the module cannot use a local model. */
  localModelApis?: readonly LocalModelApi[];
}

/** The tool profiles of a run (agent-runs section 3.2). */
export type ToolProfile = 'read-only' | 'edit-build' | 'web-research';

/** The identity of one work unit. The unit ID is `<story key>[-<part NN>]:<prompt id>:<round>`. */
export interface AgentUnit {
  id: string;
  promptId: string;
  partNumber?: number;
  round: number;
}

/** The input of one agent run. */
export interface AgentRunInput {
  /** For logs and test fakes. */
  unit: AgentUnit;
  /** The run directory. The run folder name is the unit ID with `:` replaced by `-`. */
  runDir: string;
  /** The checkout, or the run directory for runs without a checkout. */
  cwd: string;
  /**
   * True when the checkout holds code of another person (a review request).
   * A module must not load settings, rules or skills from the checkout.
   */
  untrustedCheckout?: boolean;
  /**
   * True when the agent may load the settings of the user: plugins, skills, MCP servers and so on (`agent.loadUserSettings`,
   * AC-606.15). Not set means that the module keeps them away, as far as its CLI and the login allow. The engine never sets it
   * together with `untrustedCheckout`.
   */
  loadUserSettings?: boolean;
  promptFile: string;
  toolProfile: ToolProfile;
  model?: string;
  /** One of `AgentCapabilities.effortLevels`. Not set when the role has no effort, or the module has no effort setting. */
  effort?: string;
  maxTurns: number;
  maxCostUsd: number;
  timeoutMs: number;
  stallMs: number;
  /** The full allowed environment (FR-606). The module never uses `process.env`. */
  env: Record<string, string>;
  /** Called for each output line, so the engine can see that the run is alive. */
  onOutput(line: string): void;
  /**
   * Tells the engine if a tool of the agent runs now. While one runs, the stall time does not count, because a command can be
   * silent for a long time. A module that cannot see tool calls in its output does not call it.
   */
  onToolState?(running: boolean): void;
  /** The local server of the run. Set only for a run of a local role (every run without `localModel.roles`, D-101), and then `model` is set too. */
  localModel?: LocalModelTarget;
}

export type AgentRunStatus = 'completed' | 'failed' | 'stalled' | 'timeout' | 'waiting-for-input' | 'crashed';

/**
 * The tokens that the CLI reported for the whole run. All values are whole numbers of zero or more.
 * A module sets `AgentRunOutcome.usage` only when the stream of the CLI has usage numbers. A run without them has no `usage` (not zero).
 */
export interface AgentUsage {
  inputTokens: number;
  outputTokens: number;
  /** Tokens that the CLI read from its cache. Not set when the CLI does not say. */
  cacheReadTokens?: number;
  /** Tokens that the CLI wrote to its cache. Not set when the CLI does not say. */
  cacheWriteTokens?: number;
}

/** The outcome of one agent run. The engine reads `result.json` itself. */
export interface AgentRunOutcome {
  status: AgentRunStatus;
  /** The session ID of the run. The engine only logs it, so a person can open the session in the CLI. No run continues a session. */
  sessionId?: string;
  costUsd?: number;
  turns?: number;
  /** The tokens of the run, when the CLI reports them. The core writes them to the `agent-run-end` event of the run log. */
  usage?: AgentUsage;
  logFile: string;
  message?: string;
}

/** Runs one coding agent CLI. */
export interface AgentRunner {
  readonly capabilities: AgentCapabilities;
  version(): Promise<string>;
  run(input: AgentRunInput, signal: AbortSignal): Promise<AgentRunOutcome>;
}

/** The kinds of a notification. */
export const NOTIFICATION_KINDS = [
  'questions',
  'spec-review',
  'blocked',
  'pr-ready',
  'story-ready',
  'best-practices-missing',
  'reminder',
  'breaker',
  'process-crash',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Something that a person must know or do. */
export interface Notification {
  kind: NotificationKind;
  storyKey?: string;
  projectKey?: string;
  /** The number of the part that the notification is about. Left out for a notification about the whole story. */
  part?: number;
  title: string;
  /** What to do. */
  action: string;
  /** A path or a URL. */
  where: string;
  /** The Team Lead report, for `blocked`. */
  report?: string;
  recipients: TrackerUser[];
}

/** Sends a notification to a person. A failing notifier never fails a step. */
export interface Notifier {
  readonly id: string;
  notify(n: Notification): Promise<void>;
}

/** The facts of one failure for the Team Lead advisor (FR-704). */
export interface Incident {
  story: string;
  part?: number;
  /** The prompt ID or step name. */
  step: string;
  state: string;
  errorKind: ErrorKind;
  message: string;
  /** The masked log excerpt. */
  logExcerpt: string;
  /** Round and restart counters by name. */
  counters: Record<string, number>;
  /** The limits that are left, by name. */
  limitsLeft: Record<string, number>;
  /** The last decisions for the unit, as short texts. */
  lastDecisions: string[];
  allowedActions: LeadDecisionAction[];
  planProblem?: { reason: string; missing: string[] };
}

/** Gives advice for a failure that the rules cannot classify. Code checks the advice. */
export interface LeadAdvisor {
  readonly id: string;
  advise(incident: Incident, signal: AbortSignal): Promise<LeadDecision>;
}
