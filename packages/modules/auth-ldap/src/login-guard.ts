import type { Clock } from '@railhand/core-api';
import { LoginLimiter, type LimiterOptions, type LoginAttempt } from './login-limiter.ts';

/** The table that stopped a try. */
export type GuardScope = 'source' | 'pair' | 'user';

export type GuardResult = { locked: false; attempt: LoginAttempt } | { locked: true; scope: GuardScope; retryAfterMs: number };

/** Limits of the three tables. Each part changes the defaults of one table. The defaults are in the spec (AC-1902.4, AC-1902.8, AC-1902.10). */
export interface GuardOptions {
  /** One source (address) across all user names. Default 20 failures. */
  source?: LimiterOptions;
  /** One user name from one source. Default 5 failures. */
  pair?: LimiterOptions;
  /** One user name from all sources. Default 50 failures. */
  user?: LimiterOptions;
}

/** The number of keys in each table. */
export interface GuardSizes {
  source: number;
  pair: number;
  user: number;
}

/** Joins the user name and the source. A user name has no control characters, so the separator cannot be part of it. */
function pairKey(user: string, source: string | undefined): string {
  return `${user}\u0000${source ?? ''}`;
}

/**
 * The limits of failed logins. It has three tables that are apart, so a flood of one kind of key cannot remove
 * the locks of the others:
 * - by source, across all user names: stops password spraying from one place,
 * - by user name and source: stops the guessing of one password, and a stranger cannot lock the user out of other sources,
 * - by user name, across all sources: stops guessing from many sources.
 * A try is refused when one table has a lock for its key. Only a refusal of the pair or user name table shows the
 * lock message. The state is in memory and is lost at a restart.
 */
export class LoginGuard {
  readonly #source: LoginLimiter;
  readonly #pair: LoginLimiter;
  readonly #user: LoginLimiter;

  constructor(clock: Clock, options: GuardOptions = {}) {
    this.#source = new LoginLimiter(clock, { maxFailures: 20, ...options.source });
    this.#pair = new LoginLimiter(clock, { maxFailures: 5, ...options.pair });
    this.#user = new LoginLimiter(clock, { maxFailures: 50, ...options.user });
  }

  /** The number of keys in each table. */
  sizes(): GuardSizes {
    return { source: this.#source.size(), pair: this.#pair.size(), user: this.#user.size() };
  }

  /**
   * Starts a try. `user` is the key of the user name (see `limiterKey`) and `source` the key of the address (see
   * `sourceKey`). A request without a source is not counted in the source table and shares one pair for each user name.
   */
  begin(user: string, source?: string): GuardResult {
    const tables: [GuardScope, LoginLimiter, string | undefined][] = [
      ['source', this.#source, source],
      ['pair', this.#pair, pairKey(user, source)],
      ['user', this.#user, user],
    ];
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
