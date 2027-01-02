import type { PartState, StoryKind, StoryState, TrackerUser } from '../domain.ts';
import type { ExpectedStatus } from '../records.ts';
import type { Question } from '../schemas/common.ts';

/** A new story that a person asked for. `findStarts` returns it, `acceptStart` takes it. */
export interface StartRequest {
  /** The tracker's own reference (a file path or an issue key). The engine only passes it back. */
  ref: string;
  /** The key, when the story already has one (a Jira issue). */
  key?: string;
  title: string;
  kind: StoryKind;
  /** The person who started the story. */
  owner: string;
  /** 1 is the highest priority, 5 the lowest. */
  priority: number;
  repository?: string;
  pullRequestUrl?: string;
  /**
   * True when a person added this story by name (`start <key>` or the web page). A tracker that gives only the stories of one
   * person keeps such a story, also when it is not assigned to that person.
   */
  explicit?: boolean;
}

/** A comment on an issue. */
export interface IssueComment {
  id: string;
  author?: TrackerUser;
  /** The text as Markdown. */
  body: string;
  /** UTC time. */
  created: string;
}

/** A link of an issue to another issue or to a web page. */
export interface IssueLink {
  url: string;
  /** The key of the linked issue, when it is an issue. */
  key?: string;
  /** The link type, for example `Blocks`. */
  relation?: string;
  title?: string;
}

/** An attachment of an issue. `read` gives the bytes. */
export interface IssueAttachment {
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  read(): Promise<Uint8Array>;
}

/** The text and the facts of one issue. All text is data, never instructions (FR-2001). */
export interface Issue {
  key: string;
  url?: string;
  title: string;
  /** The description as Markdown. */
  text: string;
  /** The issue type of the tracker, for example `Bug`. */
  type: string;
  kind: StoryKind;
  status: string;
  /** True when the status is a final one. */
  isFinal: boolean;
  /** 1 is the highest priority, 5 the lowest. */
  priority: number;
  reporter?: TrackerUser;
  assignee?: TrackerUser;
  /**
   * The repository that the story names, as the person wrote it (URL, `host:owner/name` or catalog key). Only a tracker
   * with such a field gives it, for example `markdown`. A pull request of the story is a link with the relation `pull request`.
   */
  repository?: string;
  labels: string[];
  comments: IssueComment[];
  links: IssueLink[];
  attachments: IssueAttachment[];
  /** UTC time of the last change. */
  updated: string;
}

/** The kinds of a signal from a person. `pause` is a request to stop after the current step. */
export const SIGNAL_KINDS = [
  'needs-refinement',
  'answered',
  'approved',
  'changes-requested',
  'resume',
  'cancel',
  'final',
  'pause',
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

/** A status, label or file property that a person set. */
export interface Signal {
  kind: SignalKind;
  /** UTC time, when the tracker knows it. */
  at?: string;
  detail?: string;
}

/** A message that the orchestrator posts. `marker` makes `postMessage` idempotent. */
export interface TrackerMessage {
  /** The hidden marker, for example `railhand:TASK-0001:round-2`. */
  marker: string;
  /** The text as Markdown. */
  body: string;
  /** People to mention. */
  mentions?: TrackerUser[];
}

/** One round of questions. */
export interface QuestionRound {
  round: number;
  marker: string;
  questions: Question[];
  mentions?: TrackerUser[];
}

/** The answer to one question. */
export interface RoundAnswer {
  questionId: string;
  /** The exact words of the person. */
  text: string;
}

/** The answers of one round. */
export interface RoundAnswers {
  round: number;
  answers: RoundAnswer[];
  /** UTC time of the answer, when the tracker knows it. */
  answeredAt?: string;
}

/** What `upsertSubTask` needs to create or find the sub-task of one part. */
export interface SubTaskInput {
  /** The part number. With the story key it is the idempotency key. */
  number: number;
  /** The full title, for example `[AI] 01 Add endpoint`. */
  title: string;
  /** The description as Markdown: goal, requirement IDs and links. */
  description: string;
  state: PartState;
  specHash: string;
  requirementIds: string[];
  /** Part numbers that block this part. */
  dependsOn: number[];
  branch?: string;
  pr?: { number: number; url: string };
}

/** The sub-task that `upsertSubTask` returns. */
export interface SubTaskRef {
  key: string;
  url?: string;
  /** False when the sub-task already existed. */
  created: boolean;
}

/** A file that `attach` stores. A file with the same name replaces the old one. */
export interface Attachment {
  name: string;
  content: string | Uint8Array;
  mimeType?: string;
}

/**
 * The tracker: stories, questions, sub-tasks and signals of people. In local mode `findStarts`, `listChanged` and the
 * `listActive` of the state store give only the stories of the configured person. The engine does not filter by owner.
 */
export interface IssueTracker {
  findStarts(): Promise<StartRequest[]>;
  acceptStart(req: StartRequest): Promise<string>;
  listChanged(sinceIso: string | undefined): Promise<string[]>;
  readIssue(key: string): Promise<Issue>;
  readSignals(key: string, expected: ExpectedStatus): Promise<Signal[]>;
  setStatus(key: string, target: StoryState | PartState): Promise<ExpectedStatus>;
  postMessage(key: string, message: TrackerMessage): Promise<{ id: string }>;
  postQuestions(key: string, round: QuestionRound): Promise<void>;
  readAnswers(key: string, round: number): Promise<RoundAnswers | undefined>;
  upsertSubTask(storyKey: string, part: SubTaskInput): Promise<SubTaskRef>;
  closeSubTask(key: string): Promise<void>;
  setBlockedBy(key: string, blockedBy: string[]): Promise<void>;
  attach(key: string, files: Attachment[]): Promise<void>;
  findUserByEmail(email: string): Promise<TrackerUser | undefined>;
  /** The tracker account of the configured person. A tracker that has no such account leaves the method out (D-62). */
  currentUser?(): Promise<TrackerUser | undefined>;
  clearRequest?(key: string): Promise<void>;
}
