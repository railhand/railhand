import type { ModuleContext } from '@railhand/core-api';

/** How long a login may take, from `begin` to `complete`. The web server keeps the cookie for the same time. */
export const LOGIN_MAX_AGE_MS = 10 * 60 * 1000;
const MIN_TOKEN_LENGTH = 16;
const FUTURE_SKEW_MS = 60 * 1000;

/** The data that `begin` gives to the web server and that `complete` gets back. */
export interface SavedLogin {
  state: string;
  nonce: string;
  codeVerifier: string;
  /** UTC ISO time of `begin`. */
  createdAt: string;
}

/** Reads the saved data of a login. It must have all four values and must not be too old. */
export function readSaved(ctx: ModuleContext, saved: Record<string, string>): SavedLogin {
  const { state, nonce, codeVerifier, createdAt } = saved;
  const ok = [state, nonce, codeVerifier].every((value) => typeof value === 'string' && value.length >= MIN_TOKEN_LENGTH);
  if (!ok || state === undefined || nonce === undefined || codeVerifier === undefined || createdAt === undefined) {
    throw ctx.error('permanent', 'The login did not start here. Start again.');
  }
  const created = Date.parse(createdAt);
  const age = ctx.clock.now().getTime() - created;
  if (Number.isNaN(created) || age < -FUTURE_SKEW_MS) throw ctx.error('permanent', 'The login data is not valid. Start again.');
  if (age > LOGIN_MAX_AGE_MS) throw ctx.error('permanent', 'The login has expired. Start again.');
  return { state, nonce, codeVerifier, createdAt };
}
