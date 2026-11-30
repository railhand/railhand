import type { AuthProvider, AuthRequest, AuthStep, AuthUser, CheckResult, ModuleContext } from '@railhand/core-api';
import { userOf } from './claims.ts';
import type { OidcBlock } from './config.ts';
import { DiscoveryCache } from './discovery.ts';
import { verifyIdToken } from './id-token.ts';
import { JwksCache } from './jwks.ts';
import { TokenError } from './jwt.ts';
import { codeChallenge, randomToken, safeEqual } from './pkce.ts';
import { readSaved } from './saved.ts';
import { exchangeCode } from './token.ts';

/** The path that the web server answers for a login callback. */
export const CALLBACK_PATH = '/login/callback';

/** Keeps only the characters of an OAuth error code, so a page never shows text that the provider controls. */
function safeCode(value: string | undefined): string {
  return (value ?? '').replace(/[^a-z_]/g, '').slice(0, 40) || 'unknown_error';
}

/** The login method `oidc`: Authorization Code flow with PKCE, `state` and `nonce` (FR-1901). */
export class OidcAuthProvider implements AuthProvider {
  readonly id = 'oidc';
  readonly kind = 'redirect';
  readonly #ctx: ModuleContext;
  readonly #config: OidcBlock;
  readonly #discovery: DiscoveryCache;
  readonly #jwks: JwksCache;

  constructor(ctx: ModuleContext, config: OidcBlock) {
    this.#ctx = ctx;
    this.#config = config;
    this.#discovery = new DiscoveryCache(ctx, config.issuer);
    this.#jwks = new JwksCache(ctx);
  }

  /** The client secret from the environment variable that the config names. Never logged. */
  async #secret(): Promise<string> {
    const secret = await this.#ctx.secrets.get(this.#config.clientSecretEnv);
    if (secret === undefined) throw this.#ctx.error('permanent', `The environment variable ${this.#config.clientSecretEnv} (oidc.clientSecretEnv) is not set`);
    return secret;
  }

  async begin(): Promise<AuthStep> {
    const discovery = await this.#discovery.get();
    await this.#secret();
    const saved = { state: randomToken(), nonce: randomToken(), codeVerifier: randomToken(), createdAt: this.#ctx.clock.now().toISOString() };
    const url = new URL(discovery.authorizationEndpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', this.#config.clientId);
    url.searchParams.set('redirect_uri', this.#config.redirectUrl);
    url.searchParams.set('scope', this.#config.scopes.join(' '));
    url.searchParams.set('state', saved.state);
    url.searchParams.set('nonce', saved.nonce);
    url.searchParams.set('code_challenge', codeChallenge(saved.codeVerifier));
    url.searchParams.set('code_challenge_method', 'S256');
    return { kind: 'redirect', url: url.toString(), saved };
  }

  async complete(req: AuthRequest, saved: Record<string, string>): Promise<AuthUser> {
    const login = readSaved(this.#ctx, saved);
    const state = req.query.state;
    if (state === undefined || !safeEqual(state, login.state)) throw this.#ctx.error('permanent', 'The login state does not match. Start again.');
    if (req.query.error !== undefined) throw this.#ctx.error('permanent', `The identity provider refused the login (${safeCode(req.query.error)})`);
    const code = req.query.code;
    if (code === undefined || code === '' || code.length > 2048) throw this.#ctx.error('permanent', 'The identity provider sent no code');
    const discovery = await this.#discovery.get();
    const idToken = await exchangeCode(this.#ctx, {
      discovery,
      clientId: this.#config.clientId,
      clientSecret: await this.#secret(),
      redirectUrl: this.#config.redirectUrl,
      code,
      codeVerifier: login.codeVerifier,
    });
    const claims = await this.#verify(idToken, login.nonce, discovery.jwksUri);
    const user = userOf(claims);
    const allowed = this.#config.groups;
    if (allowed.length > 0 && !user.groups.some((group) => allowed.includes(group))) {
      this.#ctx.logger.warn('oidc: access denied, the user is in no allowed group', { sub: user.id });
      throw this.#ctx.error('permanent', 'Access denied');
    }
    return user;
  }

  async #verify(token: string, nonce: string, jwksUri: string): Promise<Record<string, unknown>> {
    try {
      return await verifyIdToken(token, this.#jwks, { issuer: this.#config.issuer, clientId: this.#config.clientId, nonce, jwksUri, nowMs: this.#ctx.clock.now().getTime() });
    } catch (error) {
      if (!(error instanceof TokenError)) throw error;
      this.#ctx.logger.warn('oidc: the ID token was refused', { reason: error.message });
      throw this.#ctx.error('permanent', error.message);
    }
  }

  /** The check of `railhand doctor`: reads the discovery document and the keys, and looks at the secret name. No writes. */
  async check(): Promise<CheckResult> {
    try {
      await this.#secret();
      const discovery = await this.#discovery.get();
      const keys = await this.#jwks.count(discovery.jwksUri);
      if (keys === 0) return { ok: false, message: 'oidc: the provider publishes no usable signing key (RSA 2048 bit or more, or EC P-256)' };
      return { ok: true, message: `oidc: discovery and ${String(keys)} signing key(s) read from ${this.#config.issuer}`, warnings: this.#warnings(discovery.scopesSupported) };
    } catch (error) {
      return { ok: false, message: `oidc: ${error instanceof Error ? error.message : 'the check failed'}` };
    }
  }

  #warnings(scopesSupported: string[] | undefined): string[] {
    const warnings: string[] = [];
    if (new URL(this.#config.redirectUrl).pathname !== CALLBACK_PATH) warnings.push(`oidc.redirectUrl should end with ${CALLBACK_PATH}, because the web page answers only that path`);
    const missing = scopesSupported === undefined ? [] : this.#config.scopes.filter((scope) => !scopesSupported.includes(scope));
    if (missing.length > 0) warnings.push(`the provider does not list these scopes: ${missing.join(', ')}. A missing groups scope means no groups claim`);
    return warnings;
  }
}
