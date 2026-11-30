import type { ErrorKind, PartState, StoryKind, StoryState, TrackerUser } from './domain.ts';
import type { AuthUser } from './ports/platform.ts';
import type { SettingsControl } from './settings.ts';

/** One part of a story in the list of stories. */
export interface PartSummary {
  number: number;
  title: string;
  state: PartState;
  subTaskKey?: string;
  pullRequestUrl?: string;
  blockReason?: string;
}

/** One row of the list of stories. All text is already masked. */
export interface StorySummary {
  key: string;
  title: string;
  url?: string;
  kind: StoryKind;
  state: StoryState;
  owner: string;
  /** True when a person must act. */
  attention: boolean;
  /** Who acts next, in plain words. */
  actsNext: string;
  /** UTC time of the last change. */
  updated: string;
  specUrl?: string;
  pullRequestUrls: string[];
  queue?: { position: number; reason: string };
  blockReason?: string;
  /** The Team Lead report of a blocked story. */
  report?: string;
  openFailures: number;
  parts: PartSummary[];
}

/** One place in the queue of ready units. */
export interface QueueEntry {
  position: number;
  unit: string;
  reason: string;
  storyKey?: string;
}

/** What happened in a failure record (FR-706). */
export const FAILURE_WHATS = ['error', 'stall', 'agent crash', 'process crash', 'crash loop', 'breaker', 'limit'] as const;
export type FailureWhat = (typeof FAILURE_WHATS)[number];

/** The status of a failure record. It is the last event of the record. */
export const FAILURE_STATUSES = ['retrying', 'waiting', 'resolved', 'blocked', 'cancelled'] as const;
export type FailureStatus = (typeof FAILURE_STATUSES)[number];

/** One failure record. The message is masked and has at most 500 characters. */
export interface FailureRecord {
  id: string;
  /** UTC time. */
  time: string;
  storyKey?: string;
  part?: number;
  step: string;
  what: FailureWhat;
  kind: ErrorKind;
  message: string;
  attempt: number;
  limit?: number;
  decision?: string;
  status: FailureStatus;
}

/** One event in the history of a failure record. */
export interface FailureEvent {
  time: string;
  status: FailureStatus;
  decision?: string;
  reason?: string;
}

/** A failure record with the log excerpt and the history. */
export interface FailureDetails extends FailureRecord {
  logExcerpt: string;
  /** The path of the full log. The web page shows it in local mode only. */
  logPath?: string;
  /** The Team Lead report. */
  report?: string;
  history: FailureEvent[];
}

/** The state of the process. */
export interface ProcessStatus {
  /** UTC time of the start. */
  startedAt: string;
  uptimeSeconds: number;
  lastCrash?: { time: string; heartbeat?: string; units: string[] };
  killSwitch: boolean;
  breakers: { system: string; open: boolean; since?: string; failures: number }[];
  moduleChecks: { module: string; ok: boolean; message: string; checkedAt: string }[];
  lastPolls: { system: string; time?: string; ok: boolean }[];
  /** True while `railhand serve --setup` runs (FR-815). */
  setupMode?: boolean;
}

/** The result of `addIssue`. */
export interface AddIssueResult {
  key?: string;
  url?: string;
  /** What happened, in plain words. */
  message: string;
}

/** The only way a UI plugin talks to the core. All text in the answers is already masked (FR-804). */
export interface ControlApi {
  listStories(filter: { owner?: string; attention?: boolean }): Promise<StorySummary[]>;
  queue(): Promise<QueueEntry[]>;
  /** Returns at most 200 records. */
  listFailures(filter: { open?: boolean; story?: string; sinceHours?: number }): Promise<FailureRecord[]>;
  getFailure(id: string): Promise<FailureDetails | undefined>;
  status(): Promise<ProcessStatus>;
  /** The input is a key, a URL, a story file path or a pull request URL. */
  addIssue(input: string, user: AuthUser): Promise<AddIssueResult>;
  act(key: string, action: 'check' | 'cancel' | 'resume', user: AuthUser): Promise<void>;
  setKillSwitch(on: boolean, user: AuthUser): Promise<void>;
  currentTrackerUser(user: AuthUser): Promise<TrackerUser | undefined>;
  /** Module settings (section 3.11). Missing in a core without them. */
  settings?: SettingsControl;
}
