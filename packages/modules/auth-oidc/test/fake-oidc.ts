import { randomBytes } from 'node:crypto';
import type { TestContext } from 'node:test';
import { startFakeHttp, type FakeHttpReply, type FakeHttpServer, type RecordedRequest } from '@railhand/core-testkit';
import { challengeOf, makeKey, signJwt, type TestKey } from './keys.ts';

export const CLIENT_ID = 'orch-client';
export const CLIENT_SECRET = 'sekret-value-1234';
export const SECRET_ENV = 'OIDC_CLIENT_SECRET';
export const REDIRECT = 'http://127.0.0.1:8787/login/callback';
/** The time of the fixed test clock, in seconds. */
export const NOW_SEC = Date.parse('2026-10-28T10:00:00Z') / 1000;

interface PendingCode {
  nonce: string;
  challenge: string;
}

/** A small OIDC provider on 127.0.0.1. Tests change its fields before a login to make bad tokens. */
export class FakeOidc {
  readonly server: FakeHttpServer;
  /** The key that signs ID tokens. */
  signer: TestKey = makeKey('RS256', 'k1');
  /** The keys that `/jwks` publishes. */
  published: TestKey[] = [this.signer];
  /** Claim overrides. A value of `undefined` removes the claim. */
  claims: Record<string, unknown> = {};
  /** Extra header fields of the ID token. */
  header: Record<string, unknown> = {};
  /** Replaces the whole ID token when set. */
  rawToken: string | undefined;
  /** Changes of the discovery document. */
  discovery: Record<string, unknown> = {};
  tokenStatus = 200;
  readonly codes = new Map<string, PendingCode>();
  /** The last body that the token endpoint got. */
  lastTokenRequest: RecordedRequest | undefined;

  private constructor(server: FakeHttpServer) {
    this.server = server;
  }

  static async start(t?: TestContext): Promise<FakeOidc> {
    const holder: { self?: FakeOidc } = {};
    const need = (): FakeOidc => {
      if (holder.self === undefined) throw new Error('fake OIDC is not ready');
      return holder.self;
    };
    const server = await startFakeHttp(
      [
        { method: 'GET', path: '/.well-known/openid-configuration', reply: () => need().discoveryReply() },
        { method: 'GET', path: '/jwks', reply: () => ({ json: { keys: need().published.map((key) => key.jwk) } }) },
        { method: 'POST', path: '/token', reply: (request) => need().tokenReply(request) },
      ],
      t,
    );
    holder.self = new FakeOidc(server);
    return holder.self;
  }

  get issuer(): string {
    return this.server.url;
  }

  private discoveryReply(): FakeHttpReply {
    return {
      json: {
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`,
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
        response_types_supported: ['code'],
        ...this.discovery,
      },
    };
  }

  /** Acts as the browser: reads the authorize URL and gives the code that the callback gets. */
  authorize(url: string): { code: string; state: string } {
    const query = new URL(url).searchParams;
    const code = `code-${randomBytes(6).toString('hex')}`;
    this.codes.set(code, { nonce: query.get('nonce') ?? '', challenge: query.get('code_challenge') ?? '' });
    return { code, state: query.get('state') ?? '' };
  }

  buildClaims(nonce: string): Record<string, unknown> {
    const claims: Record<string, unknown> = {
      iss: this.issuer,
      sub: 'user-1',
      aud: CLIENT_ID,
      exp: NOW_SEC + 300,
      iat: NOW_SEC - 5,
      nonce,
      name: 'Anna Example',
      email: 'anna@yourcompany.example',
      email_verified: true,
      groups: ['orch-users'],
      ...this.claims,
    };
    return Object.fromEntries(Object.entries(claims).filter(([, value]) => value !== undefined));
  }

  private tokenReply(request: RecordedRequest): FakeHttpReply {
    this.lastTokenRequest = request;
    const form = new URLSearchParams(request.body);
    const pending = this.codes.get(form.get('code') ?? '');
    const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
    const secretOk = request.headers.authorization === basic || form.get('client_secret') === CLIENT_SECRET;
    const verifierOk = pending?.challenge === challengeOf(form.get('code_verifier') ?? '');
    if (this.tokenStatus !== 200) return { status: this.tokenStatus, json: { error: 'server_error' } };
    if (pending === undefined || !secretOk || !verifierOk || form.get('redirect_uri') !== REDIRECT || form.get('grant_type') !== 'authorization_code') {
      return { status: 400, json: { error: 'invalid_grant' } };
    }
    this.codes.delete(form.get('code') ?? '');
    const idToken = this.rawToken ?? signJwt(this.signer, this.buildClaims(pending.nonce), this.header);
    return { json: { id_token: idToken, access_token: 'access-1', token_type: 'Bearer' } };
  }
}
