import { z } from 'zod';
import { hasPlaceholder, isSingleFilter } from './escape.ts';

/** True for an `ldaps://host[:port]` URL without user info, path, query or fragment (AC-1902.2). */
export function isLdapsUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  const noPath = url.pathname === '' || url.pathname === '/';
  return url.protocol === 'ldaps:' && url.hostname !== '' && url.username === '' && url.password === '' && noPath && url.search === '' && url.hash === '';
}

const PLACEHOLDER = /\{[^{}]*\}/g;

function filterProblem(filter: string, allowed: readonly string[], needsOne: boolean): string | undefined {
  if (!filter.startsWith('(') || !filter.endsWith(')')) return 'The filter must start with ( and end with )';
  const found = filter.match(PLACEHOLDER) ?? [];
  const unknown = found.find((placeholder) => !allowed.includes(placeholder));
  if (unknown !== undefined) return `The filter has the unknown placeholder ${unknown}`;
  if (needsOne && found.length === 0) return `The filter must use ${allowed.join(' or ')}`;
  return undefined;
}

function filterSchema(allowed: readonly string[], needsOne: boolean): z.ZodString {
  return z.string().min(3).superRefine((filter, ctx) => {
    const problem = filterProblem(filter, allowed, needsOne);
    if (problem !== undefined) ctx.addIssue({ code: 'custom', message: problem });
  });
}

const AttributeName = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/, 'Use an LDAP attribute name');

/** The `ldap` config block (auth-plugins section 3). The keys after `caFile` are extra details of this module. */
export const LdapBlockSchema = z
  .strictObject({
    url: z.string().refine(isLdapsUrl, 'url must be an ldaps:// URL with a host and no path'),
    bindDn: z.string().min(1),
    bindPasswordEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use the name of an environment variable'),
    baseDn: z.string().min(1),
    userFilter: filterSchema(['{username}'], true),
    groupFilter: filterSchema(['{dn}', '{username}'], false).optional(),
    caFile: z.string().min(1).optional(),
    idAttribute: AttributeName.default('uid'),
    nameAttribute: AttributeName.default('cn'),
    mailAttribute: AttributeName.default('mail'),
    groupNameAttribute: AttributeName.default('cn'),
    allowedGroups: z.array(z.string().min(1)).default([]),
    timeoutSeconds: z.number().int().min(1).max(120).default(10),
  })
  .superRefine((block, ctx) => {
    if (block.allowedGroups.length > 0 && block.groupFilter === undefined) {
      ctx.addIssue({ code: 'custom', path: ['groupFilter'], message: 'allowedGroups needs a groupFilter' });
    }
    if (block.groupFilter === undefined || hasPlaceholder(block.groupFilter)) return;
    // A groupFilter without placeholder is joined with userFilter by AND (auth-plugins AC-1902.6).
    if (block.allowedGroups.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['allowedGroups'], message: 'allowedGroups needs a groupFilter with {dn} or {username}' });
    }
    if (!isSingleFilter(block.groupFilter)) {
      ctx.addIssue({ code: 'custom', path: ['groupFilter'], message: 'A groupFilter without placeholder must be one filter with balanced parentheses' });
    }
    if (!isSingleFilter(block.userFilter)) {
      ctx.addIssue({ code: 'custom', path: ['userFilter'], message: 'With a groupFilter without placeholder the userFilter must be one filter with balanced parentheses' });
    }
  });
export type LdapBlock = z.infer<typeof LdapBlockSchema>;

/** The config of the module: one entry for each key of `configKeys`. Without `ldap` no adapter is made. */
export const LdapConfigSchema = z.strictObject({ ldap: LdapBlockSchema.optional() });
export type LdapConfig = z.infer<typeof LdapConfigSchema>;
