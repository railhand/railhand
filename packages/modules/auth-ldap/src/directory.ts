import type { AuthUser } from '@railhand/core-api';
import type { LdapBlock } from './config.ts';
import type { LdapEntry } from './connection.ts';

/** The values of an attribute. The name is compared without letter case. */
export function valuesOf(entry: LdapEntry, name: string): string[] {
  const wanted = name.toLowerCase();
  for (const [key, values] of Object.entries(entry.attributes)) {
    if (key.toLowerCase() === wanted) return values.filter((value) => value !== '');
  }
  return [];
}

/** The attributes to read from the user entry, without duplicates. */
export function userAttributes(config: LdapBlock): string[] {
  return [...new Set([config.idAttribute, config.nameAttribute, config.mailAttribute])];
}

/**
 * The `{username}` of `groupFilter`: the first value of `idAttribute`, as the directory writes it. A person can log in
 * with an email or with other letter case, and a group can list its members by the stored name. An entry without the
 * attribute keeps the typed name.
 */
export function usernameOf(config: LdapBlock, entry: LdapEntry, typed: string): string {
  return valuesOf(entry, config.idAttribute)[0] ?? typed;
}

/** A group is shown by its name attribute, or by its DN when the entry has no name. */
export function groupNames(config: LdapBlock, entries: LdapEntry[]): string[] {
  const names = entries.map((entry) => valuesOf(entry, config.groupNameAttribute)[0] ?? entry.dn).filter((name) => name !== '');
  return [...new Set(names)];
}

/** True when the user is in one of the allowed groups, by name or by DN, without letter case. No list means everybody. */
export function isAllowed(config: LdapBlock, groups: LdapEntry[]): boolean {
  if (config.allowedGroups.length === 0) return true;
  const allowed = new Set(config.allowedGroups.map((group) => group.toLowerCase()));
  return groups.some((entry) => [entry.dn, ...valuesOf(entry, config.groupNameAttribute)].some((name) => allowed.has(name.toLowerCase())));
}

/** Makes the `AuthUser` from the user entry (AC-1902.1). Email is left out when the entry has none. */
export function toUser(config: LdapBlock, entry: LdapEntry, groups: string[]): AuthUser {
  const id = valuesOf(entry, config.idAttribute)[0] ?? entry.dn;
  const email = valuesOf(entry, config.mailAttribute)[0];
  return { id, name: valuesOf(entry, config.nameAttribute)[0] ?? id, ...(email === undefined ? {} : { email }), groups };
}
