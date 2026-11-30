import type { ModuleContext } from '@railhand/core-api';
import type { AuthConfig } from '../config.ts';
import { findCloudId, sitesOf } from './api-token.ts';
import { DEFAULT_ENDPOINTS, readClient, requestTokens, type OAuthEndpoints } from './oauth2-3lo.ts';
import type { AtlassianAuth, AtlassianSites } from './types.ts';

export type ClientCredentialsConfig = Extract<AuthConfig, { method: 'oauth2-client-credentials' }>;

/** A new token is requested when the cached one has less than this time left (AC-1809.3). */
export const RENEW_MARGIN_MS = 5 * 60_000;

/** Options of `createClientCredentialsAuth`. Tests give the address of a fake server. */
export interface ClientCredentialsOptions {
  endpoints?: OAuthEndpoints;
}

interface Cached {
  token: string;
  expiresAtMs: number;
}

/**
 * `oauth2-client-credentials` (AC-1809.3), for a service account in GitHub Actions or service mode.
 * The token comes from the client ID and the client secret (read from their variables at each request) and lives
 * 60 minutes. A new one is requested 5 minutes before it ends. Nothing is written to disk. One request runs at a time.
 * The cloud ID is `auth.cloudId` or the one that `accessible-resources` gives for `siteUrl`.
 */
export function createClientCredentialsAuth(config: ClientCredentialsConfig, siteUrl: string, ctx: ModuleContext, options: ClientCredentialsOptions = {}): AtlassianAuth {
  const endpoints = options.endpoints ?? DEFAULT_ENDPOINTS;
  let cached: Cached | undefined;
  let pending: Promise<string> | undefined;
  let sites: AtlassianSites | undefined;

  async function request(): Promise<string> {
    const client = await readClient(ctx, config);
    let answer;
    try {
      answer = await requestTokens(ctx, endpoints, { grant_type: 'client_credentials', client_id: client.clientId, client_secret: client.clientSecret, audience: 'api.atlassian.com' });
    } catch (error) {
      if (ctx.isOrchError(error) && error.kind === 'transient') throw error;
      throw ctx.error('permanent', `The Atlassian token request was refused (${(error as Error).message}). Check ${config.clientIdEnv} and ${config.clientSecretEnv}.`);
    }
    cached = { token: answer.access_token, expiresAtMs: ctx.clock.now().getTime() + answer.expires_in * 1000 };
    return answer.access_token;
  }

  function token(): Promise<string> {
    if (cached !== undefined && cached.expiresAtMs - ctx.clock.now().getTime() > RENEW_MARGIN_MS) return Promise.resolve(cached.token);
    pending ??= request().finally(() => {
      pending = undefined;
    });
    return pending;
  }

  return {
    method: 'oauth2-client-credentials',
    async header(): Promise<string> {
      return `Bearer ${await token()}`;
    },
    async sites(): Promise<AtlassianSites> {
      sites ??= sitesOf(siteUrl, config.cloudId ?? (await findCloudId(ctx, endpoints.resources, await token(), siteUrl)), endpoints.gateway);
      return sites;
    },
  };
}
