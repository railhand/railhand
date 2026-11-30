import type { ModuleContext } from '@railhand/core-api';
import type { AuthConfig } from '../config.ts';
import { createApiTokenAuth } from './api-token.ts';
import { createClientCredentialsAuth } from './client-credentials.ts';
import { createOAuth3loAuth } from './oauth2-3lo.ts';
import type { AtlassianAuth } from './types.ts';

/** Makes the auth method of the config.  */
export function createAuth(config: AuthConfig, siteUrl: string, ctx: ModuleContext): AtlassianAuth {
  switch (config.method) {
    case 'api-token':
      return createApiTokenAuth(config, siteUrl, ctx);
    case 'oauth2-3lo':
      return createOAuth3loAuth(config, siteUrl, ctx);
    case 'oauth2-client-credentials':
      return createClientCredentialsAuth(config, siteUrl, ctx);
  }
}

export type { AtlassianAuth, AtlassianSites } from './types.ts';
