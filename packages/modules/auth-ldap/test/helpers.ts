import type { AuthProvider } from '@railhand/core-api';
import type { LdapBlock } from '../src/config.ts';
import { LdapBlockSchema } from '../src/config.ts';
import { LdapAuthProvider } from '../src/provider.ts';
import { fixedClock, testModuleContext, type FixedClock, type TestModuleContext } from '@railhand/core-testkit';
import { SERVICE_PASSWORD, sampleDirectory, type FakeDirectory } from './fake-ldap.ts';

export const BLOCK = {
  url: 'ldaps://ldap.yourcompany.example',
  bindDn: 'cn=svc-orch,ou=services,dc=yourcompany,dc=example',
  bindPasswordEnv: 'RAILHAND_LDAP_PASSWORD',
  baseDn: 'dc=yourcompany,dc=example',
  userFilter: '(uid={username})',
  groupFilter: '(&(objectClass=groupOfNames)(member={dn}))',
};

export interface Setup {
  provider: AuthProvider;
  directory: FakeDirectory;
  clock: FixedClock;
  ctx: TestModuleContext;
}

export async function setup(patch: Partial<LdapBlock> = {}, directory: FakeDirectory = sampleDirectory()): Promise<Setup> {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const ctx = await testModuleContext({ mode: 'service', moduleId: 'ldap', clock, secrets: { RAILHAND_LDAP_PASSWORD: SERVICE_PASSWORD } });
  const config = LdapBlockSchema.parse({ ...BLOCK, ...patch });
  return { provider: new LdapAuthProvider({ config, connect: directory.connect, ctx }), directory, clock, ctx };
}

export function form(username: string, password: string): { query: Record<string, string>; form: Record<string, string>; origin: string } {
  return { query: {}, form: { username, password }, origin: 'https://orch.yourcompany.example' };
}

/** A login request that comes from one address. */
export function formFrom(address: string, username: string, password: string): ReturnType<typeof form> & { remoteAddress: string } {
  return { ...form(username, password), remoteAddress: address };
}
