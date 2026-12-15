import { stat } from 'node:fs/promises';
import { OrchError } from '@railhand/core-api';
import type { Clock, CommandIo, Issue, IssueTracker, Signal, StartRequest, StateStore } from '@railhand/core-api';
import type { CommandRequest } from '../work/requests.ts';

/** The signals that request files gave, until a tick has used them (`resume` and `cancel` of `railhand`). */
export class SignalBox {
  readonly #signals = new Map<string, Signal[]>();

  add(key: string, signal: Signal): void {
    this.#signals.set(key, [...(this.#signals.get(key) ?? []), signal]);
  }

  /** The signals of a key. They stay until `clear`. */
  of(key: string): Signal[] {
    return [...(this.#signals.get(key) ?? [])];
  }

  clear(key: string): void {
    this.#signals.delete(key);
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
  /** Runs `knowledge refresh` and `knowledge clear`. */
  knowledge(args: string[], io: CommandIo): Promise<number>;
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

/** The owner of a start request that names a key: the person who asked (the web page), else the reporter of the issue. */
function startRequestOf(issue: Issue, owner: string | undefined): StartRequest {
  return { ref: issue.key, key: issue.key, title: issue.title, kind: issue.kind, owner: owner ?? issue.reporter?.id ?? 'unknown', priority: issue.priority };
}

async function readStartIssue(deps: RequestDeps, target: string): Promise<Issue> {
  const issue = await deps.tracker.readIssue(target).catch(() => undefined);
  if (issue === undefined) throw usageError(`"${target}" is not a story file and the tracker has no issue with this key`);
  return issue;
}

/** Checks that the tracker has an issue with this key and that no story with this key is tracked. Returns the text that `startCommand` gives for it. */
export async function checkStartKey(deps: RequestDeps, key: string): Promise<string> {
  const issue = await readStartIssue(deps, key);
  const tracked = await deps.state.load(issue.key);
  if (tracked !== undefined) throw usageError(`${issue.key} is already tracked (state ${tracked.state})`);
  return `Start of ${issue.key} saved for the next tick`;
}

/**
 * `start <file | key>` (FR-302). A file goes to the inbox of the tracker, a key becomes a start request for the next tick.
 * `owner` is the owner of the story. Without it the owner is the reporter of the issue (the command line). The web page gives the logged-in user (AC-1705.1).
 */
export async function startCommand(deps: RequestDeps, target: string | undefined, owner?: string): Promise<string> {
  if (target === undefined || target === '') throw usageError('Usage: railhand start <file | key>');
  if (deps.tracker.startFromFile !== undefined && (await isFile(target))) return `Story file saved: ${await deps.tracker.startFromFile(target)}`;
  const issue = await readStartIssue(deps, target);
  deps.extraStarts.push(startRequestOf(issue, owner));
  return `Start of ${issue.key} saved for the next tick`;
}

/** `review <pr-url>`. Only a tracker with `startReview` (the `markdown` tracker) can make a review request. */
export async function reviewCommand(deps: RequestDeps, url: string | undefined): Promise<string> {
  if (url === undefined || url === '') throw usageError('Usage: railhand review <pull-request-url>');
  if (deps.tracker.startReview === undefined) throw usageError('The tracker of this setup cannot make a review request from the command line. Create an issue with the PR URL and the label railhand');
  return `Review request saved: ${await deps.tracker.startReview(url)}`;
}

/** `resume <key>` and `cancel <key>`: the signal goes to the next tick. The key is a story key or a sub-task key. */
export async function signalCommand(deps: RequestDeps, kind: 'resume' | 'cancel', key: string | undefined): Promise<string> {
  if (key === undefined || key === '') throw usageError(`Usage: railhand ${kind} <key>`);
  const known = await isKnownKey(deps, key);
  if (!known) throw usageError(`"${key}" is not the key of a story or a sub-task that is tracked`);
  deps.signals.add(key, { kind, at: deps.clock.now().toISOString(), detail: 'command' });
  return `${kind} of ${key} saved for the next tick`;
}

async function isKnownKey(deps: RequestDeps, key: string): Promise<boolean> {
  if ((await deps.state.load(key)) !== undefined) return true;
  for (const storyKey of await deps.state.listActive()) {
    const record = await deps.state.load(storyKey);
    if (record?.parts.some((part) => part.subTaskKey === key) === true) return true;
  }
  return false;
}

/** The value of `--owner <id>` in the arguments of a request, or `undefined`. */
function ownerOf(args: readonly string[]): string | undefined {
  const index = args.indexOf('--owner');
  const value = index < 0 ? undefined : args[index + 1];
  return value === undefined || value === '' ? undefined : value;
}

/** Handles one request file (AC-802.5). The result text goes to `requests/done/`, an error to `requests/failed/`. */
export async function handleRequest(deps: RequestDeps, request: CommandRequest): Promise<string> {
  const [first, ...rest] = request.args;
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
