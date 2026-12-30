import { OrchError } from '@railhand/core-api';
import type {
  Attachment,
  Clock,
  ExpectedStatus,
  Issue,
  IssueComment,
  IssueLink,
  IssueTracker,
  PartState,
  QuestionRound,
  RoundAnswers,
  Signal,
  StartRequest,
  StoryState,
  SubTaskInput,
  SubTaskRef,
  TrackerMessage,
  TrackerUser,
} from '@railhand/core-api';
import { buildStartRequest } from '../builders.ts';
import { attempt } from '../util/attempt.ts';
import { CallLog } from '../util/call-log.ts';
import { DEFAULT_START_TIME, fixedClock } from '../util/clock.ts';

/** Options of `FakeIssueTracker`. */
export interface FakeIssueTrackerOptions {
  /** Default: a `fixedClock` that does not move. A test calls `advance` to make time pass. */
  clock?: Clock;
  /** The start requests that wait. Default: one request, so the port contract can run on a fresh fake. */
  starts?: StartRequest[];
}

interface StoredIssue {
  issue: Issue;
  parent?: string;
  blockedBy: string[];
  foreignLinks: IssueLink[];
  signals: Signal[];
  rounds: Map<number, QuestionRound>;
  answers: Map<number, RoundAnswers>;
  attachments: Map<string, Attachment>;
  markers: Map<string, string>;
  changedAt: string;
}

type NewIssue = Pick<Issue, 'title' | 'kind' | 'status' | 'priority'> & Partial<Pick<Issue, 'text' | 'reporter'>>;

const SYSTEM = 'fake-tracker';

/** A copy of an issue. Attachments hold functions, so they are copied by reference. */
function snapshot(issue: Issue): Issue {
  return { ...structuredClone({ ...issue, attachments: [] }), attachments: [...issue.attachments] };
}

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content;
}

/**
 * An in-memory `IssueTracker`. It passes its own port contract.
 * `calls` records each call. The helper methods let a test play the person (answers, signals, comments).
 */
export class FakeIssueTracker implements IssueTracker {
  readonly calls = new CallLog();
  readonly #clock: Clock;
  readonly #starts: StartRequest[];
  readonly #items = new Map<string, StoredIssue>();
  readonly #users = new Map<string, TrackerUser>();
  #current: TrackerUser | undefined;
  #counter = 0;
  #ids = 0;

  constructor(options: FakeIssueTrackerOptions = {}) {
    this.#clock = options.clock ?? fixedClock(DEFAULT_START_TIME);
    this.#starts = [...(options.starts ?? [buildStartRequest()])];
  }

  // Helpers for tests. The test plays the person.

  /** Adds a start request that `findStarts` returns. */
  addStart(request: StartRequest): void {
    this.#starts.push(request);
  }

  /** Adds a user for `findUserByEmail`. */
  addUser(user: TrackerUser): void {
    if (user.email !== undefined) this.#users.set(user.email.toLowerCase(), user);
  }

  /** Sets the account that `currentUser` returns. Without it `currentUser` gives `undefined`. */
  setCurrentUser(user: TrackerUser | undefined): void {
    this.#current = user;
  }

  /** Adds a comment of a person. Returns its ID. */
  addComment(key: string, body: string, author?: TrackerUser): string {
    const stored = this.#get(key);
    const id = this.#nextId('c');
    const comment: IssueComment = { id, body, created: this.#now(), ...(author === undefined ? {} : { author }) };
    stored.issue.comments.push(comment);
    this.#touch(stored);
    return id;
  }

  /** Adds a signal that `readSignals` returns. Signals stay until `clearSignals`. */
  pushSignal(key: string, signal: Signal): void {
    const stored = this.#get(key);
    stored.signals.push(signal);
    this.#touch(stored);
  }

  /** Removes all signals of an issue. */
  clearSignals(key: string): void {
    this.#get(key).signals = [];
  }

  /** Sets the answers that `readAnswers` returns for a round. */
  setAnswers(key: string, answers: RoundAnswers): void {
    const stored = this.#get(key);
    stored.answers.set(answers.round, answers);
    this.#touch(stored);
  }

  /** Adds a link that the orchestrator did not create. `setBlockedBy` never removes it. */
  addForeignLink(key: string, link: IssueLink): void {
    const stored = this.#get(key);
    stored.foreignLinks.push(link);
    stored.issue.links.push(link);
  }

  /** The question rounds that were posted. */
  questionRounds(key: string): QuestionRound[] {
    return [...this.#get(key).rounds.values()];
  }

  /** The keys of the sub-tasks of a story. */
  subTaskKeys(storyKey: string): string[] {
    return [...this.#items].filter(([, stored]) => stored.parent === storyKey).map(([key]) => key);
  }

  /** The keys that block an issue, as `setBlockedBy` saved them. */
  blockedBy(key: string): string[] {
    return [...this.#get(key).blockedBy];
  }

  /** The files that `attach` stored for an issue. */
  storedFiles(key: string): Attachment[] {
    return [...this.#get(key).attachments.values()];
  }

  // The port.

  findStarts(): Promise<StartRequest[]> {
    this.calls.record('findStarts');
    return Promise.resolve(this.#starts.map((start) => ({ ...start })));
  }

  acceptStart(req: StartRequest): Promise<string> {
    this.calls.record('acceptStart', req);
    const index = this.#starts.findIndex((start) => start.ref === req.ref);
    if (index >= 0) this.#starts.splice(index, 1);
    this.#counter += 1;
    const key = req.key ?? `TASK-${String(this.#counter).padStart(4, '0')}`;
    // The engine accepts a start again after a stopped process. Like the real trackers, keep the story with its comments.
    if (req.key === undefined || !this.#items.has(req.key)) {
      this.#create(key, { title: req.title, kind: req.kind, status: 'ANALYZING', priority: req.priority, reporter: { id: req.owner, name: req.owner } });
    }
    return Promise.resolve(key);
  }

  listChanged(sinceIso: string | undefined): Promise<string[]> {
    this.calls.record('listChanged', sinceIso);
    const keys = [...this.#items]
      .filter(([, stored]) => stored.parent === undefined && (sinceIso === undefined || stored.changedAt > sinceIso))
      .map(([key]) => key);
    return Promise.resolve(keys);
  }

  readIssue(key: string): Promise<Issue> {
    this.calls.record('readIssue', key);
    return attempt(() => snapshot(this.#get(key).issue));
  }

  readSignals(key: string, expected: ExpectedStatus): Promise<Signal[]> {
    this.calls.record('readSignals', key, expected);
    return attempt(() => structuredClone(this.#get(key).signals));
  }

  setStatus(key: string, target: StoryState | PartState): Promise<ExpectedStatus> {
    this.calls.record('setStatus', key, target);
    return attempt(() => {
      const stored = this.#get(key);
      stored.issue.status = target;
      stored.issue.isFinal = target === 'DONE' || target === 'CANCELLED';
      this.#touch(stored);
      return { status: target, labels: [] };
    });
  }

  postMessage(key: string, message: TrackerMessage): Promise<{ id: string }> {
    this.calls.record('postMessage', key, message);
    return attempt(() => ({ id: this.#post(this.#get(key), message.marker, message.body) }));
  }

  postQuestions(key: string, round: QuestionRound): Promise<void> {
    this.calls.record('postQuestions', key, round);
    return attempt(() => {
      const stored = this.#get(key);
      stored.rounds.set(round.round, round);
      this.#post(stored, round.marker, round.questions.map((question) => `${question.id}: ${question.title}`).join('\n'));
    });
  }

  readAnswers(key: string, round: number): Promise<RoundAnswers | undefined> {
    this.calls.record('readAnswers', key, round);
    return attempt(() => structuredClone(this.#get(key).answers.get(round)));
  }

  upsertSubTask(storyKey: string, part: SubTaskInput): Promise<SubTaskRef> {
    this.calls.record('upsertSubTask', storyKey, part);
    return attempt(() => {
      this.#get(storyKey);
      const key = `${storyKey}-${String(part.number).padStart(2, '0')}`;
      const existing = this.#items.get(key);
      if (existing !== undefined) {
        existing.issue.title = part.title;
        existing.issue.text = part.description;
        existing.issue.status = part.state;
        this.#touch(existing);
        return { key, created: false };
      }
      this.#create(key, { title: part.title, kind: 'feature', status: part.state, text: part.description, priority: 3 }).parent = storyKey;
      return { key, created: true };
    });
  }

  closeSubTask(key: string): Promise<void> {
    this.calls.record('closeSubTask', key);
    return attempt(() => {
      const stored = this.#get(key);
      // A closed sub-task is a removed part, not a finished one, as in the `markdown` and Jira trackers.
      stored.issue.status = 'CANCELLED';
      stored.issue.isFinal = true;
      this.#touch(stored);
    });
  }

  setBlockedBy(key: string, blockedBy: string[]): Promise<void> {
    this.calls.record('setBlockedBy', key, blockedBy);
    return attempt(() => {
      const stored = this.#get(key);
      stored.blockedBy = [...blockedBy];
      const ours = blockedBy.map((other): IssueLink => ({ url: other, key: other, relation: 'Blocks' }));
      stored.issue.links = [...stored.foreignLinks, ...ours];
      this.#touch(stored);
    });
  }

  attach(key: string, files: Attachment[]): Promise<void> {
    this.calls.record('attach', key, files);
    return attempt(() => {
      const stored = this.#get(key);
      for (const file of files) stored.attachments.set(file.name, file);
      stored.issue.attachments = [...stored.attachments.values()].map((file) => ({
        name: file.name,
        ...(file.mimeType === undefined ? {} : { mimeType: file.mimeType }),
        sizeBytes: toBytes(file.content).byteLength,
        read: () => Promise.resolve(toBytes(file.content)),
      }));
      this.#touch(stored);
    });
  }

  currentUser(): Promise<TrackerUser | undefined> {
    this.calls.record('currentUser');
    return Promise.resolve(this.#current);
  }

  findUserByEmail(email: string): Promise<TrackerUser | undefined> {
    this.calls.record('findUserByEmail', email);
    return Promise.resolve(this.#users.get(email.toLowerCase()));
  }

  clearRequest(key: string): Promise<void> {
    this.calls.record('clearRequest', key);
    return attempt(() => {
      this.#get(key);
    });
  }

  // Private.

  #now(): string {
    return this.#clock.now().toISOString();
  }

  #nextId(prefix: string): string {
    this.#ids += 1;
    return `${prefix}-${String(this.#ids)}`;
  }

  #touch(stored: StoredIssue): void {
    stored.changedAt = this.#now();
    stored.issue.updated = stored.changedAt;
  }

  #get(key: string): StoredIssue {
    const stored = this.#items.get(key);
    if (stored === undefined) throw new OrchError('permanent', `Issue ${key} does not exist`, { system: SYSTEM, httpStatus: 404 });
    return stored;
  }

  #post(stored: StoredIssue, marker: string, body: string): string {
    const known = stored.markers.get(marker);
    if (known !== undefined) return known;
    const id = this.#nextId('c');
    stored.issue.comments.push({ id, body: `${body}\n<!-- ${marker} -->`, created: this.#now() });
    stored.markers.set(marker, id);
    this.#touch(stored);
    return id;
  }

  #create(key: string, fields: NewIssue): StoredIssue {
    const now = this.#now();
    const issue: Issue = {
      key,
      title: fields.title,
      text: fields.text ?? '',
      type: fields.kind === 'bug' ? 'Bug' : 'Story',
      kind: fields.kind,
      status: fields.status,
      isFinal: false,
      priority: fields.priority,
      labels: [],
      comments: [],
      links: [],
      attachments: [],
      updated: now,
      ...(fields.reporter === undefined ? {} : { reporter: fields.reporter }),
    };
    const stored: StoredIssue = {
      issue,
      blockedBy: [],
      foreignLinks: [],
      signals: [],
      rounds: new Map(),
      answers: new Map(),
      attachments: new Map(),
      markers: new Map(),
      changedAt: now,
    };
    this.#items.set(key, stored);
    return stored;
  }
}
