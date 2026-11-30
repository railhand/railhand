import type { ModuleContext } from '@railhand/core-api';
import { z } from 'zod';
import type { AuthConfig } from '../config.ts';
import type { AtlassianAuth, AtlassianSites } from './types.ts';

/** The host of the scoped token URLs (AC-1809.1). */
export const API_GATEWAY = 'https://api.atlassian.com';

type ApiTokenConfig = Extract<AuthConfig, { method: 'api-token' }>;

/** Removes the `/` at the end of a URL. */
export function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** The base URLs of a site. With a cloud ID (scoped token or OAuth) the calls go through the gateway. */
export function sitesOf(siteUrl: string, cloudId: string | undefined, gateway = API_GATEWAY): AtlassianSites {
  if (cloudId !== undefined) {
    const id = encodeURIComponent(cloudId);
    return { jira: `${gateway}/ex/jira/${id}`, confluence: `${gateway}/ex/confluence/${id}/wiki` };
  }
  const site = trimSlash(siteUrl);
  return { jira: site, confluence: `${site}/wiki` };
}

const SitesSchema = z.array(z.object({ id: z.string(), url: z.string() }));

/** Finds the cloud ID of the site with `GET accessible-resources`. */
export async function findCloudId(ctx: ModuleContext, resourcesUrl: string, token: string, siteUrl: string): Promise<string> {
  const answer = await ctx.http.json(resourcesUrl, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
  const parsed = SitesSchema.safeParse(answer);
  if (!parsed.success) throw ctx.error('permanent', 'Atlassian gave a list of sites that is not valid.');
  const sites = parsed.data;
  const found = sites.find((site) => trimSlash(site.url).toLowerCase() === trimSlash(siteUrl).toLowerCase());
  if (found === undefined) {
    const list = sites.map((site) => site.url).join(', ');
    throw ctx.error('permanent', `The account has no access to ${siteUrl}. Sites of this account: ${list === '' ? 'none' : list}.`);
  }
  return found.id;
}

/** Reads an environment variable through `ctx.secrets`. A missing or empty value is a `permanent` error. */
export async function requireSecret(ctx: ModuleContext, name: string): Promise<string> {
  const value = await ctx.secrets.get(name);
  if (value === undefined) throw ctx.error('permanent', `The environment variable ${name} is not set or empty.`, { variable: name });
  return value;
}

/** Basic auth with the email and an API token (AC-1809.1). Both values are read at each call. */
export function createApiTokenAuth(config: ApiTokenConfig, siteUrl: string, ctx: ModuleContext, gateway = API_GATEWAY): AtlassianAuth {
  const sites = sitesOf(siteUrl, config.cloudId, gateway);
  return {
    method: 'api-token',
    async header(): Promise<string> {
      const email = await requireSecret(ctx, config.emailEnv);
      const token = await requireSecret(ctx, config.tokenEnv);
      return `Basic ${Buffer.from(`${email}:${token}`, 'utf8').toString('base64')}`;
    },
    sites: () => Promise.resolve(sites),
  };
}
