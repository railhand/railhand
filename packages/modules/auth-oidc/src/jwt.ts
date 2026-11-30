import { verify, type KeyObject } from 'node:crypto';

/** A token problem. The message is short and safe to show to the user. It never has token text. */
export class TokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenError';
  }
}

/** The only signature algorithms. `none` and every `HS*` algorithm are never allowed. */
export const ALLOWED_ALGS = ['RS256', 'ES256'] as const;
export type JwtAlg = (typeof ALLOWED_ALGS)[number];

/** The parts of the JOSE header that the module uses. */
export interface JwtHeader {
  alg: JwtAlg;
  kid?: string;
}

/** A token split into its parts. Nothing is trusted until `verifySignature` returned true. */
export interface ParsedJwt {
  header: JwtHeader;
  /** The bytes that the signature covers: `<header>.<payload>`. */
  signingInput: Buffer;
  signature: Buffer;
  /** The still unverified payload part (URL safe base64). */
  payloadPart: string;
}

const MAX_TOKEN_LENGTH = 32_768;
const PART = /^[A-Za-z0-9_-]+$/;
/** The length of an ES256 signature (R and S, 32 bytes each, RFC 7518 section 3.4). */
const ES256_SIGNATURE_BYTES = 64;

function decodeJson(part: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new TokenError(`The token ${what} is not valid JSON`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TokenError(`The token ${what} is not a JSON object`);
  return value as Record<string, unknown>;
}

function parseHeader(part: string): JwtHeader {
  const raw = decodeJson(part, 'header');
  if (typeof raw.alg !== 'string' || !ALLOWED_ALGS.some((alg) => alg === raw.alg)) throw new TokenError('The token algorithm is not allowed');
  if ('crit' in raw) throw new TokenError('The token header is not supported');
  if (raw.kid !== undefined && typeof raw.kid !== 'string') throw new TokenError('The token header is not valid');
  return { alg: raw.alg as JwtAlg, ...(raw.kid === undefined ? {} : { kid: raw.kid }) };
}

/** Splits a compact token and checks the form and the header. The payload is not read yet. */
export function parseJwt(token: string): ParsedJwt {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) throw new TokenError('The token has a wrong size');
  const parts = token.split('.');
  const [head, payload, signature] = parts;
  if (parts.length !== 3 || head === undefined || payload === undefined || signature === undefined) throw new TokenError('The token is not a compact JWT');
  if (!PART.test(head)) throw new TokenError('The token has characters that are not allowed');
  // The header is read first, so that an unsigned token (`alg: none`) is refused for its algorithm.
  const header = parseHeader(head);
  if (!PART.test(payload) || !PART.test(signature)) throw new TokenError('The token has characters that are not allowed');
  return {
    header,
    signingInput: Buffer.from(`${head}.${payload}`, 'ascii'),
    signature: Buffer.from(signature, 'base64url'),
    payloadPart: payload,
  };
}

/** Checks the signature with the public key. Returns false for any problem, never throws. */
export function verifySignature(jwt: ParsedJwt, key: KeyObject): boolean {
  try {
    if (jwt.header.alg === 'RS256') return verify('sha256', jwt.signingInput, key, jwt.signature);
    if (jwt.signature.length !== ES256_SIGNATURE_BYTES) return false;
    return verify('sha256', jwt.signingInput, { key, dsaEncoding: 'ieee-p1363' }, jwt.signature);
  } catch {
    return false;
  }
}

/** Reads the payload. Call it only after `verifySignature` returned true. */
export function readPayload(jwt: ParsedJwt): Record<string, unknown> {
  return decodeJson(jwt.payloadPart, 'payload');
}
