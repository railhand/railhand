import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CheckRun, PullRequestDetails, Review, ReviewInput, ReviewThread } from '@railhand/core-api';

/** One pull request with everything that a person or a bot can add to it. */
export interface StoredPr {
  details: PullRequestDetails;
  threads: ReviewThread[];
  botReviews: Review[];
  reviews: ReviewInput[];
  /** The `reviews` as the port shows them, with ID, author and time. */
  postedReviews: Review[];
  reviewers: { users: string[]; teams: string[] }[];
  botReviewRequests: number;
}

/** The content of `<workDir>/modules/fake-github/state.json`. */
export interface HostState {
  schemaVersion: 1;
  threadCounter: number;
  /** Key `owner/name`, then the PR number. */
  repos: Record<string, Record<string, StoredPr>>;
  /** Checks by commit SHA. */
  checks: Record<string, CheckRun[]>;
}

/** An empty state. */
export function emptyState(): HostState {
  return { schemaVersion: 1, threadCounter: 0, repos: {}, checks: {} };
}

/** Reads the state file. A missing file gives an empty state. */
export function readState(file: string): HostState {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return emptyState();
  }
  const parsed = JSON.parse(text) as HostState;
  if ((parsed.schemaVersion as number) !== 1) throw new Error(`The state file ${file} has an unknown schemaVersion`);
  return parsed;
}

/** Writes the state in one step (temp file, then rename), so a kill never leaves half a file. */
export function writeState(file: string, state: HostState): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temp, file);
}

const LOCK_WAIT_MS = 5;
const LOCK_ATTEMPTS = 2000;
const LOCK_STALE_MS = 10_000;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Runs `fn` while the folder `<file>.lock` exists. The orchestrator and the harness (the person) both change the state file,
 * and a lock keeps their read, change and write steps apart. A lock that is older than 10 seconds belongs to a process that was killed.
 */
function withLock<T>(file: string, fn: () => T): T {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) rmSync(lock, { recursive: true, force: true });
      else if (attempt >= LOCK_ATTEMPTS) throw new Error(`The lock ${lock} is held for too long`, { cause: error });
      else sleepSync(LOCK_WAIT_MS);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/** Reads, changes and writes the state under the lock. The function must not wait. */
export function updateState<T>(file: string, change: (state: HostState) => T): T {
  return withLock(file, () => {
    const state = readState(file);
    const result = change(state);
    writeState(file, state);
    return result;
  });
}

/** The pull requests of one repository in the order of their numbers. */
export function prsOf(state: HostState, repoKey: string): StoredPr[] {
  return Object.values(state.repos[repoKey] ?? {}).sort((a, b) => a.details.number - b.details.number);
}
