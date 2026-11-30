import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** A random text from `bytes` random bytes, in the URL safe base64 alphabet. Used for `state`, `nonce` and the code verifier. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** The S256 code challenge of a code verifier: BASE64URL(SHA-256(verifier)) (RFC 7636). */
export function codeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/** Compares two texts in constant time. Texts of different length are not equal. */
export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
