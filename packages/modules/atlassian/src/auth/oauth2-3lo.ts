import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import type { AuthConfig } from '../config.ts';
import { API_GATEWAY, requireSecret, sitesOf } from './api-token.ts';
import type { AtlassianAuth, AtlassianSites } from './types.ts';

export type OAuth3loConfig = Extract<AuthConfig, { method: 'oauth2-3lo' }>;

/** The OAuth URLs. Tests give the address of a fake server. */
export interface OAuthEndpoints {
  authorize: string;
  token: string;
  resources: string;
  /** The host of the API calls (`<gateway>/ex/jira/<cloudId>`). */
  gateway: string;
}

export const DEFAULT_ENDPOINTS: OAuthEndpoints = {
  authorize: 'https://auth.atlassian.com/authorize',
  token: 'https://auth.atlassian.com/oauth/token',
  resources: `${API_GATEWAY}/oauth/token/accessible-resources`,
  gateway: API_GATEWAY,
};

/** The access token is refreshed when it has less than this time left. */
export const REFRESH_MARGIN_MS = 60_000;

/** The content of `oauth.json` (D-20). The file holds secrets, so it has the file mode 600. */
export interface OAuthFile {
  schemaVersion: 1;
  cloudId: string;
  accessToken: string;
  /** UTC ISO time. */
  accessTokenExpiresAt: string;
  refreshToken: string;
  scope?: string;
}

const TokenAnswerSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

/** The answer of the token endpoint. */
export type TokenAnswer = z.infer<typeof TokenAnswerSchema>;

/** `<dataDir>/oauth.json`. On Windows (no file modes) it is in the user profile folder (AC-1809.2). */
export function tokenFilePath(ctx: ModuleContext, platform: string = process.platform): string {
  return platform === 'win32' ? join(ctx.paths.home, '.railhand', 'atlassian-oauth.json') : join(ctx.dataDir, 'oauth.json');
}

/** Reads the token file. A missing or unreadable file gives `undefined`. */
export async function readTokenFile(path: string): Promise<OAuthFile | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as Partial<OAuthFile>;
    const valid = value.schemaVersion === 1 && [value.cloudId, value.accessToken, value.accessTokenExpiresAt, value.refreshToken].every((entry) => typeof entry === 'string');
    return valid ? (value as OAuthFile) : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the token file with the mode 600. The write is atomic. */
export async function writeTokenFile(ctx: ModuleContext, path: string, file: OAuthFile): Promise<void> {
  await ctx.fs.writeFileAtomic(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
}

/** Reads the client ID and the client secret from their variables. */
export async function readClient(ctx: ModuleContext, config: { clientIdEnv: string; clientSecretEnv: string }): Promise<{ clientId: string; clientSecret: string }> {
  return { clientId: await requireSecret(ctx, config.clientIdEnv), clientSecret: await requireSecret(ctx, config.clientSecretEnv) };
}

/**
 * Stops when the token file has a `schemaVersion` other than 1 (D-20). Such a file is from another version of `railhand`.
 * It is never read as "no login" and never replaced by a new login. A missing file, a broken file or a file without
 * a version passes.
 */
export async function rejectOtherVersion(ctx: ModuleContext, path: string): Promise<void> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return;
  }
  const version = (value as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (version === undefined || version === 1) return;
  throw ctx.error('permanent', `The token file ${path} has schemaVersion ${JSON.stringify(version)}, but this version of railhand reads only schemaVersion 1. Use the newer railhand, or delete the file and run "railhand atlassian login" on purpose.`);
}

/** Asks the token endpoint (authorization code or refresh token). An answer without an access token or an expiry time is refused. */
export async function requestTokens(ctx: ModuleContext, endpoints: OAuthEndpoints, body: Record<string, string>): Promise<TokenAnswer> {
  const answer = await ctx.http.json(endpoints.token, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  const parsed = TokenAnswerSchema.safeParse(answer);
  if (!parsed.success) throw ctx.error('permanent', 'The token answer has no access token or no expiry time.');
  return parsed.data;
}

/** Builds the file content from a token answer. A refresh answer without a new refresh token keeps the old one. */
export function fileFrom(answer: TokenAnswer, now: Date, cloudId: string, previous?: OAuthFile): OAuthFile {
  const refreshToken = answer.refresh_token ?? previous?.refreshToken;
  if (refreshToken === undefined) throw new Error('The token answer has no refresh token. Add the scope offline_access.');
  const scope = answer.scope ?? previous?.scope;
  return {
    schemaVersion: 1,
    cloudId,
    accessToken: answer.access_token,
    accessTokenExpiresAt: new Date(now.getTime() + answer.expires_in * 1000).toISOString(),
    refreshToken,
    ...(scope === undefined ? {} : { scope }),
  };
}

/** Options of `createOAuth3loAuth`. Tests change them. */
export interface OAuth3loOptions {
  endpoints?: OAuthEndpoints;
  platform?: string;
}

const LOGIN_HINT = 'Run "railhand atlassian login".';

/**
 * `oauth2-3lo` (AC-1809.2). The refresh token and the access token are in `oauth.json`. `header()` refreshes the
 * access token when it has less than a minute left. One refresh runs at a time, because Atlassian replaces the
 * refresh token at each refresh. The cloud ID comes from the login.
 */
export function createOAuth3loAuth(config: OAuth3loConfig, siteUrl: string, ctx: ModuleContext, options: OAuth3loOptions = {}): AtlassianAuth {
  const endpoints = options.endpoints ?? DEFAULT_ENDPOINTS;
  const path = tokenFilePath(ctx, options.platform);
  let refreshing: Promise<OAuthFile> | undefined;

  const fresh = (file: OAuthFile): boolean => Date.parse(file.accessTokenExpiresAt) - ctx.clock.now().getTime() > REFRESH_MARGIN_MS;

  async function load(): Promise<OAuthFile> {
    const file = await readTokenFile(path);
    if (file !== undefined) return file;
    await rejectOtherVersion(ctx, path);
    throw ctx.error('permanent', `No Atlassian login was found in ${path}. ${LOGIN_HINT}`);
  }

  async function refresh(): Promise<OAuthFile> {
    const current = await load();
    if (fresh(current)) return current;
    const client = await readClient(ctx, config);
    let answer: TokenAnswer;
    try {
      answer = await requestTokens(ctx, endpoints, { grant_type: 'refresh_token', client_id: client.clientId, client_secret: client.clientSecret, refresh_token: current.refreshToken });
    } catch (error) {
      // A short outage (429, 5xx, network) must not send the person to a new login.
      if (ctx.isOrchError(error) && error.kind === 'transient') throw error;
      throw ctx.error('permanent', `The Atlassian login could not be refreshed (${(error as Error).message}). ${LOGIN_HINT}`);
    }
    const next = fileFrom(answer, ctx.clock.now(), current.cloudId, current);
    await writeTokenFile(ctx, path, next);
    return next;
  }

  async function current(): Promise<OAuthFile> {
    const file = await load();
    if (fresh(file)) return file;
    refreshing ??= refresh().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  }

  return {
    method: 'oauth2-3lo',
    async header(): Promise<string> {
      return `Bearer ${(await current()).accessToken}`;
    },
    async sites(): Promise<AtlassianSites> {
      return sitesOf(siteUrl, (await current()).cloudId, endpoints.gateway);
    },
  };
}
