import { checkClaims, CLOCK_SKEW_SEC } from './claims.ts';
import type { JwksCache } from './jwks.ts';
import { parseJwt, readPayload, TokenError, verifySignature } from './jwt.ts';

/** What the ID token must match. */
export interface IdTokenExpectation {
  issuer: string;
  clientId: string;
  nonce: string;
  jwksUri: string;
  /** The time now, in milliseconds. */
  nowMs: number;
}

/**
 * Checks an ID token in this order: form and header (algorithm allowlist), signature with the key of its `kid`,
 * and only then the claims (issuer, audience, expiry, nonce, subject). Returns the claims or throws a `TokenError`.
 */
export async function verifyIdToken(token: string, jwks: JwksCache, expect: IdTokenExpectation): Promise<Record<string, unknown>> {
  const jwt = parseJwt(token);
  const keys = await jwks.keysFor(expect.jwksUri, jwt.header);
  if (!keys.some((entry) => verifySignature(jwt, entry.key))) throw new TokenError('The token signature is not valid');
  const claims = readPayload(jwt);
  checkClaims(claims, { issuer: expect.issuer, clientId: expect.clientId, nonce: expect.nonce, nowSec: Math.floor(expect.nowMs / 1000), skewSec: CLOCK_SKEW_SEC });
  return claims;
}
