import type { Clock } from '@railhand/core-api';

/** Limits of the lockout (AC-1902.4). */
export interface LimiterOptions {
  /** Failures that cause a lock. Default 5. */
  maxFailures?: number;
  /** The time in which failures count, in milliseconds. Default 15 minutes. */
  windowMs?: number;
  /** How long a lock lasts, in milliseconds. Default 15 minutes. */
  lockMs?: number;
  /** The most keys that the table keeps. When it is full, the oldest key without a lock goes first. Default 10000. */
  maxKeys?: number;
}

/** One try. It counts as a failure until `succeed` or `release` is called. */
export interface LoginAttempt {
  /** The password was right: the try is not a failure and the earlier failures of the user name are forgotten. */
  succeed(): void;
  /** The try ended for a reason that is not the user's fault (the directory was down): it is not a failure. */
  release(): void;
}

export type BeginResult = { locked: false; attempt: LoginAttempt } | { locked: true; retryAfterMs: number };

interface Failure {
  at: number;
}

interface Entry {
  failures: Failure[];
  lockedUntil: number;
}

/**
 * Counts failed logins for each key in memory (a user name, a source or a pair, see `LoginGuard`).
 * A try counts as a failure from the moment it starts, so tries that run at the same time cannot bypass the limit.
 * A refused try is not counted, so it does not make the lock longer. The state is lost at a restart.
 */
export class LoginLimiter {
  readonly #clock: Clock;
  readonly #max: number;
  readonly #window: number;
  readonly #lock: number;
  readonly #maxKeys: number;
  readonly #table = new Map<string, Entry>();

  constructor(clock: Clock, options: LimiterOptions = {}) {
    this.#clock = clock;
    this.#max = options.maxFailures ?? 5;
    this.#window = options.windowMs ?? 15 * 60_000;
    this.#lock = options.lockMs ?? 15 * 60_000;
    this.#maxKeys = options.maxKeys ?? 10_000;
  }

  /** The number of keys in the table. */
  size(): number {
    return this.#table.size;
  }

  /** Starts a try. Returns `locked` with the wait time, or the attempt to finish. */
  begin(key: string): BeginResult {
    const now = this.#clock.now().getTime();
    this.#prune(now);
    const entry = this.#table.get(key) ?? { failures: [], lockedUntil: 0 };
    if (entry.lockedUntil > now) return { locked: true, retryAfterMs: entry.lockedUntil - now };
    entry.lockedUntil = 0;
    const failure: Failure = { at: now };
    entry.failures.push(failure);
    if (entry.failures.length >= this.#max) entry.lockedUntil = now + this.#lock;
    this.#table.delete(key);
    this.#table.set(key, entry);
    this.#trim(now);
    return { locked: false, attempt: this.#attempt(key, entry, failure) };
  }

  #attempt(key: string, entry: Entry, failure: Failure): LoginAttempt {
    let done = false;
    const drop = (): void => {
      if (entry.failures.length === 0 && entry.lockedUntil === 0 && this.#table.get(key) === entry) this.#table.delete(key);
    };
    const release = (): void => {
      if (done) return;
      done = true;
      entry.failures = entry.failures.filter((other) => other !== failure);
      // The lock counted this try. Without it there may be too few failures, whichever try set the lock.
      if (entry.failures.length < this.#max) entry.lockedUntil = 0;
      drop();
    };
    const succeed = (): void => {
      if (done) return;
      done = true;
      entry.failures = [];
      entry.lockedUntil = 0;
      drop();
    };
    return { succeed, release };
  }

  #prune(now: number): void {
    for (const [key, entry] of this.#table) {
      entry.failures = entry.failures.filter((failure) => now - failure.at < this.#window);
      if (entry.failures.length === 0 && entry.lockedUntil <= now) this.#table.delete(key);
    }
  }

  #trim(now: number): void {
    while (this.#table.size > this.#maxKeys) {
      const oldest = this.#oldestKey(now);
      if (oldest === undefined) return;
      this.#table.delete(oldest);
    }
  }

  /** The oldest key without a lock. A locked key is chosen only when every key is locked. */
  #oldestKey(now: number): string | undefined {
    let first: string | undefined;
    for (const [key, entry] of this.#table) {
      first ??= key;
      if (entry.lockedUntil <= now) return key;
    }
    return first;
  }
}
