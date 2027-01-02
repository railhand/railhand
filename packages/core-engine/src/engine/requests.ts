import { stat } from 'node:fs/promises';
import { OrchError } from '@railhand/core-api';
import type { Clock, CommandIo, Issue, IssueTracker, Signal, StartRequest, StateStore, StoryRecord } from '@railhand/core-api';
import { RequestLater } from '../work/requests.ts';
import type { CommandRequest } from '../work/requests.ts';

/** Story and part states that are final: `resume` and `cancel` cannot act on them (AC-318.3). */
const FINAL_STATES: ReadonlySet<string> = new Set(['DONE', 'CANCELLED']);

/** The signals that request files gave, until a tick has used them (`resume` and `cancel` of `railhand`). */
export class SignalBox {
  readonly #signals = new Map<string, Signal[]>();
  readonly #stories = new Map<string, string>();

  /** Keeps a signal for a story key or a sub-task key. `storyKey` is the story of that key. */
  add(key: string, signal: Signal, storyKey: string = key): void {
    this.#signals.set(key, [...(this.#signals.get(key) ?? []), signal]);
    this.#stories.set(key, storyKey);
  }

  /** The signals of a key. They stay until `clear`. */
  of(key: string): Signal[] {
    return [...(this.#signals.get(key) ?? [])];
  }

  /** The story of a key that has signals. */
  storyOf(key: string): string {
    return this.#stories.get(key) ?? key;
  }

  clear(key: string): void {
    this.#signals.delete(key);
    this.#stories.delete(key);
  }

  keys(): string[] {
    return [...this.#signals.keys()];
  }
}

/** The tracker methods of the `markdown` module that start a story from a file or a review request (D-30). */
export interface TrackerStarts {
  startFromFile?(file: string): Promise<string>;
  startReview?(url: string): Promise<string>;
}

/** What the request handlers need. */
export interface RequestDeps {
  tracker: IssueTracker & TrackerStarts;
  state: StateStore;
  clock: Clock;
  signals: SignalBox;
  /** Start requests that the next tick accepts (a `start <key>` request). */
  extraStarts: StartRequest[];
  /** The configured person in local mode, who owns a key that the command line starts (AC-302.5). `undefined` in other modes. */
  localOwner?(): Promise<string | undefined>;
  /** Runs `knowledge refresh` and `knowledge clear`. */
  knowledge(args: string[], io: CommandIo): Promise<number>;
  /** Runs `cleanup [<key>]` (FR-816). */
  cleanup?(key: string | undefined, user: string): Promise<{ lines: string[]; failed: boolean }>;
  /** Called for a `check` request: the tick that handles it polls the tracker (AC-807.1). */
  onCheck?(): void;
}

/** The usage error of a command that this tracker cannot run (exit code 2, D-30). */
export function usageError(message: string): OrchError {
  return new OrchError('permanent', message, { system: 'engine', details: { exitCode: 2 } });
}

export async function isFile(path: string): Promise<boolean> {
  return stat(path).then((entry) => entry.isFile(), () => false);
}

/**
 * The repository and the pull request that an issue names, for a start request that is made from the issue. Without them
 * the first record of the story would lose what its story file says (AC-1102.49).
 */
export function storyTargets(issue: Issue): Pick<StartRequest, 'repository' | 'pullRequestUrl'> {
  // The tracker gives the pull request of a story file as a link, for example a `pr-fix` story of `markdown`.
  const pullRequestUrl = issue.links.find((link) => link.relation === 'pull request')?.url;
  return {
    ...(issue.repository === undefined ? {} : { repository: issue.repository }),
    ...(pullRequestUrl === undefined ? {} : { pullRequestUrl }),
  };
}

/** The start request of a key that a person names. Without an owner the reporter of the issue is the owner. */
function startRequestOf(issue: Issue, owner: string | undefined): StartRequest {
  return { ref: issue.key, key: issue.key, title: issue.title, kind: issue.kind, owner: owner ?? issue.reporter?.id ?? 'unknown', priority: issue.priority, explicit: true, ...storyTargets(issue) };
}

/**
 * True for an unfinished story of this owner that the tracker does not list, for example after a re-assignment in Jira.
 * An explicit start takes it back (AC-302.8).
 */
export async function isLeftOut(state: StateStore, record: StoryRecord, owner: string): Promise<boolean> {
  return record.owner === owner && !FINAL_STATES.has(record.state) && !(await state.listActive()).includes(record.key);
}

async function readStartIssue(deps: RequestDeps, target: string): Promise<Issue> {
  const issue = await deps.tracker.readIssue(target).catch(() => undefined);
  if (issue === undefined) throw usageError(`"${target}" is not a story file and the tracker has no issue with this key`);
  return issue;
}

/**
 * Checks that the tracker has an issue with this key and that no story with this key is tracked, except a story of `owner` that
 * is left out. Returns the text that `startCommand` gives for it.
 */
export async function checkStartKey(deps: RequestDeps, key: string, owner: string): Promise<string> {
  const issue = await readStartIssue(deps, key);
  const tracked = await deps.state.load(issue.key);
  if (tracked !== undefined && !(await isLeftOut(deps.state, tracked, owner))) throw usageError(`${issue.key} is already tracked (state ${tracked.state})`);
  return `Start of ${issue.key} saved for the next tick`;
}

/**
 * `start <file | key>` (FR-302). A file goes to the inbox of the tracker, a key becomes a start request for the next tick.
 * `owner` is the owner of the story, the web page gives the logged-in user (AC-1705.1). Without it (the command line) the owner is
 * the configured person in local mode, else the reporter of the issue.
 */
export async function startCommand(deps: RequestDeps, target: string | undefined, owner?: string): Promise<string> {
  if (target === undefined || target === '') throw usageError('Usage: railhand start <file | key>');
  if (deps.tracker.startFromFile !== undefined && (await isFile(target))) return `Story file saved: ${await deps.tracker.startFromFile(target)}`;
  const issue = await readStartIssue(deps, target);
  deps.extraStarts.push(startRequestOf(issue, owner ?? (await deps.localOwner?.())));
  return `Start of ${issue.key} saved for the next tick`;
}

/** `review <pr-url>`. Only a tracker with `startReview` (the `markdown` tracker) can make a review request. */
export async function reviewCommand(deps: RequestDeps, url: string | undefined): Promise<string> {
  if (url === undefined || url === '') throw usageError('Usage: railhand review <pull-request-url>');
  if (deps.tracker.startReview === undefined) throw usageError('The tracker of this setup cannot make a review request from the command line. Create an issue with the PR URL and the label railhand');
  return `Review request saved: ${await deps.tracker.startReview(url)}`;
}

/** The refusal of a `cancel` that names a sub-task. No rule of a part reads `cancel`, so only a whole story can end (AC-318.4). */
export function partCancelRefusal(subTaskKey: string, storyKey: string): string {
  return `${subTaskKey} is a sub-task of the story ${storyKey}. Only a whole story can be cancelled, so give the key ${storyKey}`;
}

interface SignalTarget {
  record: StoryRecord;
  /** Set when the key names a sub-task of the story rather than the story itself. */
  partState?: string;
}

/** `resume <key>` and `cancel <key>`: the signal goes to the next tick. The key of `resume` can also be a sub-task key. */
export async function signalCommand(deps: RequestDeps, kind: 'resume' | 'cancel', key: string | undefined, onlyStory?: string): Promise<string> {
  if (key === undefined || key === '') throw usageError(`Usage: railhand ${kind} <key>`);
  const target = await findSignalTarget(deps, key);
  if (target === undefined) throw usageError(`"${key}" is not the key of a story or a sub-task that is tracked`);
  // Before the check of `--issue`: else a person who gives the sub-task key as `--issue` gets no word about the real reason.
  if (kind === 'cancel' && target.partState !== undefined) throw usageError(partCancelRefusal(key, target.record.key));
  // A pass that is limited to another story never reads this signal, and the signal is only in memory. So refuse it.
  if (onlyStory !== undefined && target.record.key !== onlyStory) {
    throw usageError(`${key} belongs to the story ${target.record.key}, but --issue is ${onlyStory}. Give --issue the key of that story`);
  }
  const verb = kind === 'resume' ? 'resumed' : 'cancelled';
  if (FINAL_STATES.has(target.record.state)) throw usageError(`${target.record.key} is already ${target.record.state} and cannot be ${verb}`);
  if (kind === 'resume' && target.partState !== undefined && FINAL_STATES.has(target.partState)) {
    throw usageError(`${key} is already ${target.partState} and cannot be ${verb}`);
  }
  deps.signals.add(key, { kind, at: deps.clock.now().toISOString(), detail: 'command' }, target.record.key);
  return `${kind} of ${key} saved for the next tick`;
}

async function findSignalTarget(deps: RequestDeps, key: string): Promise<SignalTarget | undefined> {
  const direct = await deps.state.load(key);
  if (direct !== undefined) return { record: direct };
  for (const storyKey of await deps.state.listActive()) {
    // The tick logs a story that cannot be loaded. It must not stop the search in the other stories.
    const record = await deps.state.load(storyKey).catch(() => undefined);
    const part = record?.parts.find((entry) => entry.subTaskKey === key);
    if (record !== undefined && part !== undefined) return { record, partState: part.state };
  }
  return undefined;
}

/** The value of `--owner <id>` in the arguments of a request, or `undefined`. */
function ownerOf(args: readonly string[]): string | undefined {
  const index = args.indexOf('--owner');
  const value = index < 0 ? undefined : args[index + 1];
  return value === undefined || value === '' ? undefined : value;
}

/** A `cleanup` request. A story that could not be cleaned moves the request to `requests/failed/`. */
async function cleanupRequest(deps: RequestDeps, key: string | undefined, user: string): Promise<string> {
  const report = await deps.cleanup?.(key, user);
  if (report === undefined) throw usageError('This process cannot clean stories');
  if (report.failed) throw new OrchError('permanent', report.lines.join('\n'), { system: 'engine' });
  return report.lines.join('\n');
}

/**
 * The story that a `start <key>`, `resume`, `cancel` or `cleanup <key>` request is about. A `start <file>` and the other commands
 * give `undefined`: what they do is saved at once, so no story limit matters for them.
 */
async function storyOfRequest(deps: RequestDeps, command: string, key: string | undefined): Promise<string | undefined> {
  if (key === undefined || key === '') return undefined;
  if (command === 'cleanup') return key;
  if (command === 'start') return (await isFile(key)) ? undefined : key;
  if (command !== 'resume' && command !== 'cancel') return undefined;
  return (await findSignalTarget(deps, key))?.record.key;
}

/**
 * Handles one request file (AC-802.5). The result text goes to `requests/done/`, an error to `requests/failed/`. With `only` the
 * tick is limited to one story (`run-once --issue`). A request of another story then stays for a later tick, because a signal and
 * a start request are kept in memory only, and this tick would lose them.
 */
export async function handleRequest(deps: RequestDeps, request: CommandRequest, only?: string): Promise<string> {
  const [first, ...rest] = request.args;
  const story = only === undefined ? undefined : await storyOfRequest(deps, request.command, first);
  if (story !== undefined && story !== only) throw new RequestLater(`The tick is limited to the story ${String(only)}`);
  switch (request.command) {
    case 'check':
      deps.onCheck?.();
      return 'The tick polls the tracker and the code hosts';
    case 'start':
      return startCommand(deps, first, ownerOf(rest));
    case 'review':
      return reviewCommand(deps, first);
    case 'resume':
    case 'cancel':
      return signalCommand(deps, request.command, first);
    case 'cleanup':
      return cleanupRequest(deps, first, request.user);
    case 'knowledge refresh':
    case 'knowledge clear': {
      const lines: string[] = [];
      const io: CommandIo = { out: (text) => lines.push(text), err: (text) => lines.push(text) };
      const code = await deps.knowledge([request.command.slice('knowledge '.length), first, ...rest].filter((arg): arg is string => arg !== undefined), io);
      if (code !== 0) throw new OrchError('permanent', lines.join('\n') || `${request.command} failed`, { system: 'engine' });
      return lines.join('\n');
    }
    default:
      throw usageError(`The command "${request.command}" cannot be queued`);
  }
}
