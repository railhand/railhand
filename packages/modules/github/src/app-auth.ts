import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import type { ModuleContext } from '@railhand/core-api';

const JWT_BACK_SECONDS = 60;
const JWT_LIFETIME_SECONDS = 9 * 60;

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

/** Reads a private key from the text of a variable. Escaped line breaks (`\n`) are accepted, as secret stores often hold them. */
export function parsePrivateKey(text: string, envName: string, ctx: ModuleContext): KeyObject {
  try {
    return createPrivateKey(text.includes('\\n') && !text.includes('\n') ? text.replaceAll('\\n', '\n') : text);
  } catch {
    // The reason of the crypto library is dropped on purpose: it must not carry any part of the key.
    throw ctx.error('permanent', `The variable ${envName} does not hold a valid RSA private key in PEM format.`);
  }
}

/** Makes an RS256 JWT of a GitHub App with `node:crypto` (AC-1202.2): `iat` 60 s before now, `exp` 9 minutes after now. */
export function signAppJwt(appId: string, key: KeyObject, now: Date): string {
  const seconds = Math.floor(now.getTime() / 1000);
  const head = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify({ iat: seconds - JWT_BACK_SECONDS, exp: seconds + JWT_LIFETIME_SECONDS, iss: appId }));
  const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key);
  return `${head}.${body}.${base64url(signature)}`;
}
