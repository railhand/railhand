import type { Clock } from '@railhand/core-api';
import { LoginLimiter, type LimiterOptions, type LoginAttempt } from './login-limiter.ts';

/** The table that stopped a try. */
export type GuardScope = 'source' | 'pair' | 'user';

export type GuardResult = { locked: false; attempt: LoginAttempt } | { locked: true; scope: GuardScope; retryAfterMs: number };

/** Limits of the tables. Each part changes the defaults of one kind of table. The defaults are in the spec (AC-1902.4, AC-1902.8, AC-1902.10). */
export interface GuardOptions {
  /** One source (address) across all user names. Default 20 failures. */
  source?: LimiterOptions;
  /** One user name, or one entry, from one source. Default 5 failures. */
  pair?: LimiterOptions;
  /** One user name, or one entry, from all sources. Default 50 failures. */
  user?: LimiterOptions;
}

/** The number of keys in the tables of the source and of the user name. */
export interface GuardSizes {
  source: number;
  pair: number;
  user: number;
}

/** One table that a try must pass, with its key. A table without a key is not used. */
type Check = [GuardScope, LoginLimiter, string | undefined];

/**
 * Joins a user name or a DN with the source. A user name has no control characters and a DN from a directory writes
 * a NUL as `\00`, so the separator cannot be part of them.
 */
function pairKey(who: string, source: string | undefined): string {
  return `${who}\u0000${source ?? ''}`;
}

/**
 * The limits of failed logins. It has tables that are apart, so a flood of one kind of key cannot remove
 * the locks of the others:
 * - by source, across all user names: stops password spraying from one place,
 * - by user name and source: stops the guessing of one password, and a stranger cannot lock the user out of other sources,
 * - by user name, across all sources: stops guessing from many sources,
 * - by the DN of the found entry, with and without the source: the same two limits for all names of one entry.
 * A try is refused when one table has a lock for its key. The state is in memory and is lost at a restart.
 */
export class LoginGuard {
  readonly #source: LoginLimiter;
  readonly #pair: LoginLimiter;
  readonly #user: LoginLimiter;
  readonly #entryPair: LoginLimiter;
  readonly #entryUser: LoginLimiter;

  constructor(clock: Clock, options: GuardOptions = {}) {
    this.#source = new LoginLimiter(clock, { maxFailures: 20, ...options.source });
    this.#pair = new LoginLimiter(clock, { maxFailures: 5, ...options.pair });
    this.#user = new LoginLimiter(clock, { maxFailures: 50, ...options.user });
    this.#entryPair = new LoginLimiter(clock, { maxFailures: 5, ...options.pair });
    this.#entryUser = new LoginLimiter(clock, { maxFailures: 50, ...options.user });
  }

  /** The number of keys in the tables of the source and of the user name. */
  sizes(): GuardSizes {
    return { source: this.#source.size(), pair: this.#pair.size(), user: this.#user.size() };
  }

  /**
   * Starts a try. `user` is the key of the user name (see `limiterKey`) and `source` the key of the address (see
   * `sourceKey`). A request without a source is not counted in the source table and shares one pair for each user name.
   */
  begin(user: string, source?: string): GuardResult {
    return this.#beginAll([
      ['source', this.#source, source],
      ['pair', this.#pair, pairKey(user, source)],
      ['user', this.#user, user],
    ]);
  }

  /**
   * Starts the second check of a try, when the directory found the entry (AC-1902.19). `dn` is the DN as the directory
   * gives it, so every name of the entry has the same key. The source table counted the try already.
   */
  beginEntry(dn: string, source?: string): GuardResult {
    return this.#beginAll([
      ['pair', this.#entryPair, pairKey(dn, source)],
      ['user', this.#entryUser, dn],
    ]);
  }

  /** Counts the try in every table, or in none when one of them has a lock. */
  #beginAll(tables: Check[]): GuardResult {
    const attempts = new Map<GuardScope, LoginAttempt>();
    for (const [scope, table, key] of tables) {
      if (key === undefined) continue;
      const result = table.begin(key);
      if (result.locked) {
        // A refused try is not counted anywhere, so the tries of the earlier tables are taken back.
        for (const attempt of attempts.values()) attempt.release();
        return { locked: true, scope, retryAfterMs: result.retryAfterMs };
      }
      attempts.set(scope, result.attempt);
    }
    return { locked: false, attempt: this.#combine(attempts) };
  }

  /** A good login clears the failures of its pair only. The other tables only take back this try. */
  #combine(attempts: Map<GuardScope, LoginAttempt>): LoginAttempt {
    return {
      succeed: () => {
        attempts.get('pair')?.succeed();
        attempts.get('source')?.release();
        attempts.get('user')?.release();
      },
      release: () => {
        for (const attempt of attempts.values()) attempt.release();
      },
    };
  }
}
