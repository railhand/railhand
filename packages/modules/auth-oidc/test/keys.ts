import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

/** A signing key pair that a test makes for itself. */
export interface TestKey {
  kid: string;
  alg: 'RS256' | 'ES256';
  privateKey: KeyObject;
  /** The public key as a JWK with `kid`, `use` and `alg`. */
  jwk: Record<string, unknown>;
}

export function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

let counter = 0;

/** Makes a new RSA 2048 or EC P-256 key pair. */
export function makeKey(alg: 'RS256' | 'ES256' = 'RS256', kid = `key-${String(++counter)}`): TestKey {
  const pair = alg === 'RS256' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg };
  return { kid, alg, privateKey: pair.privateKey, jwk };
}

/** Signs `header.payload` with the key. */
export function signJwt(key: TestKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const head = b64url(JSON.stringify({ alg: key.alg, typ: 'JWT', kid: key.kid, ...header }));
  const input = `${head}.${b64url(JSON.stringify(claims))}`;
  const signature =
    key.alg === 'RS256' ? sign('sha256', Buffer.from(input), key.privateKey) : sign('sha256', Buffer.from(input), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64url(signature)}`;
}

/** Builds a token with any header and a fixed signature text, for the `none` and `HS256` cases. */
export function rawJwt(header: Record<string, unknown>, claims: Record<string, unknown>, signature = ''): string {
  return `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}.${signature}`;
}

/** The S256 code challenge of a verifier. */
export function challengeOf(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}
