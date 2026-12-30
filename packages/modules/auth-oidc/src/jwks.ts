import { createPublicKey, type KeyObject } from 'node:crypto';
import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import { TokenError, type JwtAlg, type JwtHeader } from './jwt.ts';
import { requestJson } from './remote.ts';

const JwksSchema = z.looseObject({ keys: z.array(z.record(z.string(), z.unknown())).max(100) });

/** How long loaded keys are used (one hour). */
export const JWKS_MAX_AGE_MS = 60 * 60 * 1000;
/** The shortest time between two reloads that an unknown `kid` causes. It stops a request storm from forged tokens. */
export const JWKS_RELOAD_GAP_MS = 30 * 1000;
const MIN_RSA_BITS = 2048;

/** One usable signing key of the provider. */
export interface SigningKey {
  kid?: string;
  alg: JwtAlg;
  key: KeyObject;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function importRsa(jwk: Record<string, unknown>): KeyObject | undefined {
  const n = text(jwk.n);
  const e = text(jwk.e);
  if (n === undefined || e === undefined) return undefined;
  const key = createPublicKey({ key: { kty: 'RSA', n, e }, format: 'jwk' });
  return (key.asymmetricKeyDetails?.modulusLength ?? 0) >= MIN_RSA_BITS ? key : undefined;
}

function importEc(jwk: Record<string, unknown>): KeyObject | undefined {
  const x = text(jwk.x);
  const y = text(jwk.y);
  if (jwk.crv !== 'P-256' || x === undefined || y === undefined) return undefined;
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' });
  return key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : undefined;
}

/** Turns one JWK into a signing key. Returns `undefined` for a key that the module must not use. */
export function toSigningKey(jwk: Record<string, unknown>): SigningKey | undefined {
  const alg: JwtAlg | undefined = jwk.kty === 'RSA' ? 'RS256' : jwk.kty === 'EC' ? 'ES256' : undefined;
  if (alg === undefined) return undefined;
  if (jwk.use !== undefined && jwk.use !== 'sig') return undefined;
  if (jwk.alg !== undefined && jwk.alg !== alg) return undefined;
  if (Array.isArray(jwk.key_ops) && !jwk.key_ops.includes('verify')) return undefined;
  try {
    const key = alg === 'RS256' ? importRsa(jwk) : importEc(jwk);
    const kid = text(jwk.kid);
    return key === undefined ? undefined : { alg, key, ...(kid === undefined ? {} : { kid }) };
  } catch {
    return undefined;
  }
}

interface Loaded {
  uri: string;
  at: number;
  keys: SigningKey[];
}

/** The signing keys of the provider: cached for one hour and loaded again once for an unknown `kid` (AC-1901.3). */
export class JwksCache {
  readonly #ctx: ModuleContext;
  #loaded: Loaded | undefined;
  #lastReload: number | undefined;
  #pending: Promise<Loaded> | undefined;

  constructor(ctx: ModuleContext) {
    this.#ctx = ctx;
  }

  #nowMs(): number {
    return this.#ctx.clock.now().getTime();
  }

  #isFresh(uri: string): boolean {
    return this.#loaded !== undefined && this.#loaded.uri === uri && this.#nowMs() - this.#loaded.at < JWKS_MAX_AGE_MS;
  }

  async #load(uri: string): Promise<void> {
    this.#pending ??= (async (): Promise<Loaded> => {
      const doc = await requestJson(this.#ctx, 'key request', uri, JwksSchema);
      const keys = doc.keys.map(toSigningKey).filter((entry): entry is SigningKey => entry !== undefined);
      return { uri, at: this.#nowMs(), keys };
    })();
    try {
      this.#loaded = await this.#pending;
    } finally {
      this.#pending = undefined;
    }
  }

  #select(header: JwtHeader): SigningKey[] {
    const keys = this.#loaded?.keys ?? [];
    return keys.filter((entry) => entry.alg === header.alg && (header.kid === undefined || entry.kid === header.kid));
  }

  /**
   * The keys that can check a token with this header. At most one is returned for a header without `kid`.
   * A login that finds no key while the keys are loading waits for that load. The gap limits only new requests.
   */
  async keysFor(uri: string, header: JwtHeader): Promise<SigningKey[]> {
    let fresh = false;
    if (!this.#isFresh(uri)) {
      await this.#load(uri);
      fresh = true;
    }
    let found = this.#select(header);
    const loading = this.#pending !== undefined;
    const gapOver = this.#lastReload === undefined || this.#nowMs() - this.#lastReload >= JWKS_RELOAD_GAP_MS;
    if (found.length === 0 && !fresh && header.kid !== undefined && (loading || gapOver)) {
      if (!loading) this.#lastReload = this.#nowMs();
      await this.#load(uri);
      found = this.#select(header);
    }
    if (header.kid === undefined && found.length > 1) throw new TokenError('The token has no kid and the provider has more than one signing key');
    if (found.length === 0) throw new TokenError('No signing key of the provider fits the token');
    return found;
  }

  /** The number of usable keys, for `check`. It always loads the keys. */
  async count(uri: string): Promise<number> {
    await this.#load(uri);
    return this.#loaded?.keys.length ?? 0;
  }
}
