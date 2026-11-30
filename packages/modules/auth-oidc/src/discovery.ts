import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import { ALLOWED_ALGS } from './jwt.ts';
import { requestJson } from './remote.ts';
import { isSecureUrl } from './url.ts';

const DiscoverySchema = z.looseObject({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  jwks_uri: z.string(),
  response_types_supported: z.array(z.string()).optional(),
  id_token_signing_alg_values_supported: z.array(z.string()).optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  scopes_supported: z.array(z.string()).optional(),
});
type Document = z.infer<typeof DiscoverySchema>;

/** How long the discovery document is used (one hour). */
export const DISCOVERY_MAX_AGE_MS = 60 * 60 * 1000;

/** The checked parts of the discovery document. */
export interface Discovery {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** How the client sends its secret to the token endpoint. */
  authMethod: 'basic' | 'post';
  scopesSupported?: string[];
}

/** The discovery address of an issuer: `<issuer>/.well-known/openid-configuration` (OIDC Discovery 1.0 section 4). */
export function discoveryUrl(issuer: string): string {
  return `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
}

function authMethodOf(doc: Document): 'basic' | 'post' | undefined {
  const methods = doc.token_endpoint_auth_methods_supported;
  if (methods === undefined || methods.includes('client_secret_basic')) return 'basic';
  return methods.includes('client_secret_post') ? 'post' : undefined;
}

/** Checks the document. Returns the problem as text, or `undefined` when it is good. */
function problemOf(doc: Document, issuer: string, allowLoopback: boolean): string | undefined {
  if (doc.issuer !== issuer) return 'The issuer in the discovery document does not match oidc.issuer';
  const endpoints = [doc.authorization_endpoint, doc.token_endpoint, doc.jwks_uri];
  if (!endpoints.every((url) => isSecureUrl(url, allowLoopback))) return 'The discovery document has an endpoint that is not an https URL';
  if (doc.response_types_supported && !doc.response_types_supported.includes('code')) return 'The provider does not support the authorization code flow';
  const algs = doc.id_token_signing_alg_values_supported;
  if (algs && !ALLOWED_ALGS.some((alg) => algs.includes(alg))) return 'The provider signs ID tokens with no algorithm that the module accepts (RS256, ES256)';
  const methods = doc.code_challenge_methods_supported;
  if (methods && !methods.includes('S256')) return 'The provider does not support PKCE with S256';
  if (authMethodOf(doc) === undefined) return 'The provider supports no client authentication that the module can use (client_secret_basic, client_secret_post)';
  return undefined;
}

/** Reads and checks the discovery document of the issuer. It keeps the answer for one hour. */
export class DiscoveryCache {
  readonly #ctx: ModuleContext;
  readonly #issuer: string;
  #value: { at: number; discovery: Discovery } | undefined;
  #pending: Promise<Discovery> | undefined;

  constructor(ctx: ModuleContext, issuer: string) {
    this.#ctx = ctx;
    this.#issuer = issuer;
  }

  async #fetch(): Promise<Discovery> {
    const allowLoopback = this.#ctx.mode !== 'service';
    if (!isSecureUrl(this.#issuer, allowLoopback)) throw this.#ctx.error('permanent', 'oidc.issuer must be an https URL');
    const doc = await requestJson(this.#ctx, 'discovery request', discoveryUrl(this.#issuer), DiscoverySchema);
    const problem = problemOf(doc, this.#issuer, allowLoopback);
    if (problem !== undefined) throw this.#ctx.error('permanent', problem);
    const authMethod = authMethodOf(doc) ?? 'basic';
    return {
      authorizationEndpoint: doc.authorization_endpoint,
      tokenEndpoint: doc.token_endpoint,
      jwksUri: doc.jwks_uri,
      authMethod,
      ...(doc.scopes_supported === undefined ? {} : { scopesSupported: doc.scopes_supported }),
    };
  }

  /** The checked discovery data. */
  async get(): Promise<Discovery> {
    const now = this.#ctx.clock.now().getTime();
    if (this.#value !== undefined && now - this.#value.at < DISCOVERY_MAX_AGE_MS) return this.#value.discovery;
    this.#pending ??= this.#fetch();
    try {
      const discovery = await this.#pending;
      this.#value = { at: now, discovery };
      return discovery;
    } finally {
      this.#pending = undefined;
    }
  }
}
