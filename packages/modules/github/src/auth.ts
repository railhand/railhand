import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import { parsePrivateKey, signAppJwt } from './app-auth.ts';
import type { CodeHostAuth } from './config.ts';
import type { Site } from './site.ts';

/** Gives the token for the next API call. */
export interface TokenSource {
  token(): Promise<string>;
  /** The endpoint that `check()` reads: the current user for a token, the app for an App. */
  readonly checkPath: string;
  /** The bearer value for `check()`: the token, or the App JWT (the endpoint `/app` needs the JWT). */
  checkToken(): Promise<string>;
}

/** The part of a `codeHosts[]` entry that the token source needs. */
export interface TokenSourceSite {
  site: Site;
  orgs: readonly string[];
}

type AppAuth = Extract<CodeHostAuth, { appIdEnv: string }>;

const REFRESH_BEFORE_MS = 5 * 60_000;

const InstallationSchema = z.object({ id: z.number().int().positive() });

/** The ID of an installation from an answer of GitHub. A wrong answer must not become the URL `/installations/undefined/`. */
function installationIdOf(ctx: ModuleContext, answer: unknown): number {
  const parsed = InstallationSchema.safeParse(answer);
  if (!parsed.success) throw ctx.error('permanent', 'GitHub gave an installation answer without a valid id.');
  return parsed.data.id;
}

interface Cached {
  token: string;
  expiresAtMs: number;
}

async function readSecret(ctx: ModuleContext, name: string): Promise<string> {
  const value = await ctx.secrets.get(name);
  if (value === undefined) throw ctx.error('permanent', `The environment variable ${name} is not set or empty.`);
  return value;
}

function bearer(jwt: string): { headers: Record<string, string> } {
  return { headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'railhand' } };
}

/**
 * GitHub App auth (AC-1202.2). A JWT signed with the App key finds the installation of the first org
 * (or uses `installationId`) and asks for an installation token. One `codeHosts[]` entry uses this one installation for all
 * its calls (AC-1202.5). The token is cached until 5 minutes before `expires_at`.
 * The key and the tokens are never logged and never put into an error message.
 */
function appTokenSource(auth: AppAuth, ctx: ModuleContext, where: TokenSourceSite): TokenSource {
  let installationId = auth.installationId;
  let cached: Cached | undefined;
  let pending: Promise<string> | undefined;

  const jwt = async (): Promise<string> => {
    const appId = await readSecret(ctx, auth.appIdEnv);
    const key = parsePrivateKey(await readSecret(ctx, auth.privateKeyEnv), auth.privateKeyEnv, ctx);
    return signAppJwt(appId, key, ctx.clock.now());
  };

  const installationOf = async (login: string, apiJwt: string): Promise<number> => {
    const base = where.site.apiUrl;
    const name = encodeURIComponent(login);
    try {
      return installationIdOf(ctx, await ctx.http.json(`${base}/orgs/${name}/installation`, bearer(apiJwt)));
    } catch (error) {
      if (!ctx.isOrchError(error) || error.httpStatus !== 404) throw error;
      return installationIdOf(ctx, await ctx.http.json(`${base}/users/${name}/installation`, bearer(apiJwt)));
    }
  };

  const findInstallation = async (apiJwt: string): Promise<number> => {
    const first = where.orgs[0];
    if (first !== undefined) return installationOf(first, apiJwt);
    const all = await ctx.http.json(`${where.site.apiUrl}/app/installations?per_page=2`, bearer(apiJwt));
    if (!Array.isArray(all) || all.length !== 1) {
      throw ctx.error('permanent', 'The App has no installation or several. Set auth.installationId or list the org in orgs.');
    }
    return installationIdOf(ctx, all[0]);
  };

  const refresh = async (): Promise<string> => {
    const apiJwt = await jwt();
    installationId ??= await findInstallation(apiJwt);
    const answer = await ctx.http.json<{ token?: string; expires_at?: string }>(`${where.site.apiUrl}/app/installations/${String(installationId)}/access_tokens`, {
      method: 'POST',
      ...bearer(apiJwt),
    });
    const expiresAtMs = answer.expires_at === undefined ? Number.NaN : Date.parse(answer.expires_at);
    if (answer.token === undefined || answer.token === '' || Number.isNaN(expiresAtMs)) {
      throw ctx.error('permanent', 'GitHub gave no installation token or no expiry time.');
    }
    cached = { token: answer.token, expiresAtMs };
    return answer.token;
  };

  return {
    checkPath: '/app',
    checkToken: jwt,
    async token() {
      if (cached !== undefined && ctx.clock.now().getTime() < cached.expiresAtMs - REFRESH_BEFORE_MS) return cached.token;
      pending ??= refresh().finally(() => {
        pending = undefined;
      });
      return pending;
    },
  };
}

/**
 * Makes the token source of one `codeHosts[]` entry.
 * Token auth reads the variable at each call, so a rotated token works without a restart.
 * GitHub App auth is in `appTokenSource` (AC-1202.2).
 */
export function createTokenSource(auth: CodeHostAuth, ctx: ModuleContext, where: TokenSourceSite): TokenSource {
  if (!('tokenEnv' in auth)) return appTokenSource(auth, ctx, where);
  const token = async (): Promise<string> => readSecret(ctx, auth.tokenEnv);
  return { checkPath: '/user', checkToken: token, token };
}

/**
 * The environment of the orchestrator's own git calls (AC-1202.3, D-24).
 * The token goes into an extra header, never into a URL or an argument.
 */
export function gitAuthEnv(site: Site, token: string): Record<string, string> {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${site.webOrigin}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}
