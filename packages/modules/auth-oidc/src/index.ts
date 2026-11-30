import type { CheckResult, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { OidcConfigSchema, type OidcConfig } from './config.ts';
import { OidcAuthProvider } from './provider.ts';

export { DEFAULT_SCOPES, OidcBlockSchema, OidcConfigSchema, type OidcBlock, type OidcConfig } from './config.ts';
export { OidcAuthProvider, CALLBACK_PATH } from './provider.ts';
export { TokenError, ALLOWED_ALGS } from './jwt.ts';

async function check(instance: ModuleInstance): Promise<CheckResult> {
  const adapter = instance.adapters.find((entry) => entry.adapter instanceof OidcAuthProvider)?.adapter;
  if (!(adapter instanceof OidcAuthProvider)) return { ok: true, message: 'oidc: not configured (no oidc block), the login method is not available' };
  return adapter.check();
}

const provider: ModuleProvider<OidcConfig> = {
  id: 'oidc',
  configSchema: OidcConfigSchema,
  create(config, ctx): Promise<ModuleInstance> {
    if (config.oidc === undefined) return Promise.resolve({ adapters: [] });
    return Promise.resolve({ adapters: [{ port: 'AuthProvider', id: 'oidc', adapter: new OidcAuthProvider(ctx, config.oidc) }] });
  },
  check,
};

export default provider;
