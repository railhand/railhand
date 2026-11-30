import type { AuthUser } from '@railhand/core-api';
import { TokenError } from './jwt.ts';
import { safeEqual } from './pkce.ts';

/** What the ID token must match (OIDC Core 1.0 section 3.1.3.7). */
export interface ClaimExpectation {
  issuer: string;
  clientId: string;
  nonce: string;
  /** The time now, in seconds. */
  nowSec: number;
  skewSec: number;
}

/** The clock skew that the module accepts for `exp`, `nbf` and `iat` (AC-1901.2). */
export const CLOCK_SKEW_SEC = 60;

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function checkAudience(claims: Record<string, unknown>, clientId: string): void {
  const aud = claims.aud;
  const list = typeof aud === 'string' ? [aud] : Array.isArray(aud) ? aud : [];
  if (!list.some((entry) => typeof entry === 'string' && safeEqual(entry, clientId))) throw new TokenError('The token audience does not match this client');
  const azp = claims.azp;
  if (azp !== undefined && (typeof azp !== 'string' || !safeEqual(azp, clientId))) throw new TokenError('The token authorized party does not match this client');
  if (list.length > 1 && azp === undefined) throw new TokenError('The token authorized party is missing');
}

function checkTimes(claims: Record<string, unknown>, expect: ClaimExpectation): void {
  if (!isNumber(claims.exp)) throw new TokenError('The token has no valid exp');
  if (expect.nowSec > claims.exp + expect.skewSec) throw new TokenError('The token has expired');
  if (claims.nbf !== undefined && (!isNumber(claims.nbf) || claims.nbf > expect.nowSec + expect.skewSec)) throw new TokenError('The token is not valid yet');
  if (claims.iat !== undefined && (!isNumber(claims.iat) || claims.iat > expect.nowSec + expect.skewSec)) throw new TokenError('The token was issued in the future');
}

/** Checks issuer, audience, authorized party, times, nonce and subject. Throws a `TokenError`. */
export function checkClaims(claims: Record<string, unknown>, expect: ClaimExpectation): void {
  if (typeof claims.iss !== 'string' || !safeEqual(claims.iss, expect.issuer)) throw new TokenError('The token issuer does not match');
  checkAudience(claims, expect.clientId);
  checkTimes(claims, expect);
  if (typeof claims.nonce !== 'string' || !safeEqual(claims.nonce, expect.nonce)) throw new TokenError('The token nonce does not match');
  if (typeof claims.sub !== 'string' || claims.sub === '' || claims.sub.length > 255) throw new TokenError('The token has no valid subject');
}

/** The groups claim: a list of texts, or one text. Anything else gives no groups. */
export function groupsOf(claims: Record<string, unknown>): string[] {
  const raw = claims.groups;
  if (typeof raw === 'string') return raw === '' ? [] : [raw];
  return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === 'string' && entry !== '') : [];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 200) : undefined;
}

/**
 * Makes the `AuthUser` from checked claims. The e-mail is left out when `email_verified` is not the boolean `true`
 * and is present, because the tracker maps the e-mail to a person and an unverified address must not do that.
 */
export function userOf(claims: Record<string, unknown>): AuthUser {
  const email = text(claims.email);
  const verified = claims.email_verified === undefined || claims.email_verified === true;
  const id = claims.sub as string;
  return {
    id,
    name: text(claims.name) ?? text(claims.preferred_username) ?? (verified ? email : undefined) ?? id,
    ...(email !== undefined && verified ? { email } : {}),
    groups: groupsOf(claims),
  };
}
