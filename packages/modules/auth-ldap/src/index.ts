import { readFile } from 'node:fs/promises';
import { rootCertificates } from 'node:tls';
import type { CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { isLdapsUrl, LdapConfigSchema, type LdapBlock, type LdapConfig } from './config.ts';
import type { ConnectSettings, LdapConnect } from './connection.ts';
import { fillFilter } from './escape.ts';
import { createLdaptsConnect, isReadableFilter } from './ldapts-client.ts';
import { LdapAuthProvider } from './provider.ts';

const instances = new WeakMap<ModuleInstance, LdapAuthProvider | undefined>();

async function readCa(block: LdapBlock, ctx: ModuleContext): Promise<string[] | undefined> {
  if (block.caFile === undefined) return undefined;
  let pem: string;
  try {
    pem = await readFile(ctx.paths.expand(block.caFile), 'utf8');
  } catch {
    throw ctx.error('permanent', `The CA file ${block.caFile} cannot be read`);
  }
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) throw ctx.error('permanent', `The CA file ${block.caFile} has no PEM certificate`);
  return [...rootCertificates, pem];
}

/** A filter that cannot be read fails at each login, so it stops the start. Fixed words stand for the user. */
function checkFilters(block: LdapBlock, ctx: ModuleContext): void {
  const values = { username: 'name', dn: 'cn=name' };
  for (const key of ['userFilter', 'groupFilter'] as const) {
    const filter = block[key];
    if (filter !== undefined && !isReadableFilter(fillFilter(filter, values))) {
      throw ctx.error('permanent', `ldap.${key} is not a valid LDAP filter. Check the parentheses, and that no space or line break stands between two parts`);
    }
  }
}

/** Makes the module provider. `connectorFor` is the seam for tests. The default one uses `ldapts`. */
export function makeProvider(connectorFor: (settings: ConnectSettings) => LdapConnect = createLdaptsConnect): ModuleProvider<LdapConfig> {
  async function create(config: LdapConfig, ctx: ModuleContext): Promise<ModuleInstance> {
    const instance: ModuleInstance = { adapters: [] };
    const block = config.ldap;
    if (block === undefined) {
      instances.set(instance, undefined);
      return instance;
    }
    if (!isLdapsUrl(block.url)) throw ctx.error('permanent', 'ldap.url must be an ldaps:// URL. Plain ldap:// is not allowed');
    checkFilters(block, ctx);
    if ((await ctx.secrets.get(block.bindPasswordEnv)) === undefined) {
      throw ctx.error('permanent', `The environment variable ${block.bindPasswordEnv} (ldap.bindPasswordEnv) is not set`);
    }
    const ca = await readCa(block, ctx);
    const connect = connectorFor({ url: block.url, timeoutMs: block.timeoutSeconds * 1000, ...(ca === undefined ? {} : { ca }) });
    const adapter = new LdapAuthProvider({ config: block, connect, ctx });
    instances.set(instance, adapter);
    instance.adapters.push({ port: 'AuthProvider', id: 'ldap', adapter });
    return instance;
  }

  async function check(instance: ModuleInstance): Promise<CheckResult> {
    const adapter = instances.get(instance);
    if (adapter === undefined) return { ok: true, message: 'The ldap block is not set, so the login method ldap is not available' };
    return adapter.checkService();
  }

  return { id: 'ldap', configSchema: LdapConfigSchema, create, check };
}

/** The module provider (core-api section 3.3). */
const provider: ModuleProvider<LdapConfig> = makeProvider();

export default provider;
export { LdapAuthProvider } from './provider.ts';
export { escapeFilterValue } from './escape.ts';
